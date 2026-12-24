import { Conversation, Message, Ndr, Brand, OptOut } from '../models/index.js';
import { createTmsClient } from '../tms/client.js';
import { classify } from '../agent/classify/index.js';
import { respond } from '../agent/engine.js';
import { greeting, render, MULTILINGUAL_HINT } from '../agent/templates.js';
import { writeToTms } from './writeback.js';
import { addDeliveryFailed, addEvent } from './timeline.js';
import { decrypt, encrypt, newToken, sha, tenantOf } from '../security.js';
import { saveNdr } from './ndr.js';

export const clientFor = (apiKey) => createTmsClient({ apiKey });

export async function clientForConversation(conv) {
  const { apiKeyEnc } = await Conversation.findById(conv._id).select('+apiKeyEnc');
  const apiKey = decrypt(apiKeyEnc);
  return { apiKey, client: clientFor(apiKey) };
}

export class NotFound extends Error {}

const sent = async (conv, texts, from = 'bot') => {
  if (!texts.length) return [];
  await Message.insertMany(texts.map((text) => ({ conversationId: conv._id, from, text })));
  return texts.map((text) => ({ text }));
};

export async function startConversation({ apiKey, awb }) {
  const tenant = tenantOf(apiKey);
  const client = clientFor(apiKey);
  const raw = await client.getNdr(awb);
  if (!raw) throw new NotFound(`No NDR for AWB ${awb}`);
  const ndr = await saveNdr(tenant, raw);
  await addDeliveryFailed(tenant, ndr);

  const phoneHash = sha(ndr.customer.phone);
  const shipment = await client.getShipment(awb).catch(() => null);
  const optedOut = shipment?.opted_out || (await OptOut.exists({ tenant, phoneHash }));
  const brand = await Brand.findOne({ name: ndr.brand }).lean();

  const preferred = ndr.customer.preferredLanguage;
  const language = ['en', 'hi', 'ta', 'hinglish'].includes(preferred) ? preferred : 'en';
  const conv = await Conversation.create({
    tenant, apiKeyEnc: encrypt(apiKey), token: newToken(), awb, ndrId: ndr.ndrId,
    brand: ndr.brand, reasonCode: ndr.reasonCode, language,
    status: optedOut ? 'opted_out' : 'open',
  });
  if (optedOut) {
    await addEvent(tenant, awb, 'NOT_CONTACTED', 'customer has opted out');
    return { conv, messages: [] };
  }

  let text = greeting({
    lang: language, tone: brand?.tone, reasonCode: ndr.reasonCode,
    vars: { name: ndr.customer.name.split(' ')[0], brand: ndr.brand, item: ndr.items?.[0]?.name ?? 'item', amount: ndr.codAmount },
  });
  text += preferred ? '\nReply STOP to opt out.' : `\n${MULTILINGUAL_HINT}`;
  conv.lastOutboundAt = new Date();
  await conv.save();
  await addEvent(tenant, awb, 'CONVERSATION_STARTED', ndr.reasonCode, 'bot');
  return { conv, messages: await sent(conv, [text]) };
}

// How many more chats may be started without a person asking. OUTREACH_LIMIT caps the
// total for a demo deployment; leave it unset for no cap.
export async function outreachRoom(tenant) {
  const limit = Number(process.env.OUTREACH_LIMIT || Infinity);
  return Math.max(0, limit - (await Conversation.countDocuments({ tenant })));
}

// Messages of one conversation are handled one at a time, in order.
const queues = new Map();
function inOrder(id, fn) {
  const run = (queues.get(id) ?? Promise.resolve()).catch(() => {}).then(fn);
  queues.set(id, run);
  return run.finally(() => queues.get(id) === run && queues.delete(id));
}

export function customerMessage(id, text) {
  return inOrder(String(id), async () => {
    const conv = await Conversation.findById(id);
    if (!conv) throw new NotFound('Unknown conversation');
    const { apiKey, client } = await clientForConversation(conv);
    const { tenant, awb, ndrId } = conv;
    const ndr = await Ndr.findOne({ tenant, ndrId }).lean();
    const brand = await Brand.findOne({ name: conv.brand }).lean();

    await Message.create({ conversationId: conv._id, from: 'customer', text });
    conv.firstReplyAt ??= new Date();
    conv.lastCustomerAt = new Date();
    conv.reminderSentAt = undefined; // a new silence gets its own reminder
    await addEvent(tenant, awb, 'CUSTOMER_REPLIED', '', 'customer');

    const write = (action, payload) =>
      writeToTms({ client, apiKey, tenant, awb, ndrId, action, payload, conversationId: conv._id });
    const deps = {
      async classify(t) {
        const heard = await classify(t, { conv, ndr });
        for (const [k, v] of Object.entries(heard.usage ?? {})) conv.llm[k] = (conv.llm[k] ?? 0) + v;
        return heard;
      },
      write,
      checkPincode: (pin) => client.checkPincode(pin),
      shipmentStatus: () => client.getShipment(awb),
      note: (type, detail) => addEvent(tenant, awb, type, detail, 'bot'),
      async optOut() {
        // Recorded locally first: even if the TMS is down we never message again.
        await OptOut.updateOne(
          { tenant, phoneHash: sha(ndr.customer.phone) },
          { $setOnInsert: { awb } },
          { upsert: true },
        );
        await write('optout', {});
        await Conversation.updateMany({ tenant, awb, _id: { $ne: conv._id } }, { status: 'opted_out' });
      },
    };

    let replies;
    try {
      replies = await respond({ conv, ndr, brand, text, deps });
    } catch (err) {
      await addEvent(tenant, awb, 'ERROR', err.message);
      conv.status = 'handoff';
      conv.closeReason = 'system error';
      replies = [render('handoff', conv.language)];
    }
    if (replies.length) conv.lastOutboundAt = new Date();
    conv.markModified('pending');
    await conv.save();
    return sent(conv, replies);
  });
}

// An ops agent writing to the customer. Opt-out applies to humans too.
export async function opsMessage(conv, text) {
  if (conv.status === 'opted_out') throw new Error('Customer has opted out');
  conv.takenOver = true;
  conv.lastOutboundAt = new Date();
  await conv.save();
  await addEvent(conv.tenant, conv.awb, 'OPS_MESSAGE', '', 'ops');
  return sent(conv, [text], 'ops');
}
