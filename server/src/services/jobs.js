// Background work: one reminder then hand to ops, retry pending writes, poll for NDRs.
import { Conversation, Message, Ndr, Write } from '../models/index.js';
import { render } from '../agent/templates.js';
import { sendIntent } from './writeback.js';
import { saveNdr } from './ndr.js';
import { addEvent } from './timeline.js';
import { clientFor, outreachRoom, startConversation } from './conversations.js';
import { decrypt, tenantOf } from '../security.js';
import { log } from '../logger.js';

const MINUTE = 60_000;

export async function sendReminders(now = new Date(), afterMinutes = Number(process.env.REMINDER_AFTER_MINUTES || 120)) {
  const cutoff = new Date(now - afterMinutes * MINUTE);
  const silent = await Conversation.find({ status: 'open', takenOver: false, lastOutboundAt: { $lte: cutoff } }).limit(100);
  for (const conv of silent) {
    if (conv.lastCustomerAt > conv.lastOutboundAt) continue;
    if (!conv.reminderSentAt) {
      await Message.create({ conversationId: conv._id, from: 'bot', text: render('reminder', conv.language, { brand: conv.brand }) });
      conv.reminderSentAt = conv.lastOutboundAt = now;
      await addEvent(conv.tenant, conv.awb, 'REMINDER_SENT', '', 'bot');
    } else {
      conv.status = 'handoff';
      conv.closeReason = 'no reply after reminder';
      await addEvent(conv.tenant, conv.awb, 'HANDOFF', conv.closeReason);
    }
    await conv.save();
  }
}

export async function retryPendingWrites(now = new Date()) {
  const pending = await Write.find({ status: 'pending', updatedAt: { $lte: new Date(now - 20_000) } }).select('+apiKeyEnc').limit(20);
  for (const intent of pending) {
    const client = clientFor(decrypt(intent.apiKeyEnc));
    const res = await sendIntent(client, intent, 'system').catch((err) => ({ status: 'error', error: err.message }));
    // After many tries a person has to look. The intent keeps its key.
    if (res.status === 'failed' || (res.status === 'pending' && intent.attempts >= 20)) {
      intent.status = 'failed';
      await intent.save();
      await Conversation.updateOne({ _id: intent.conversationId }, { status: 'handoff', closeReason: 'TMS write failed' });
      await addEvent(intent.tenant, intent.awb, 'HANDOFF', 'TMS write failed');
    }
  }
}

// The webhook drops events, so this poll is the source of truth. Upserts de-duplicate by ndr_id.
export async function syncNdrs(apiKey) {
  const tenant = tenantOf(apiKey);
  let count = 0;
  for await (const page of clientFor(apiKey).ndrPages({ status: 'open' })) {
    for (const raw of page) await saveNdr(tenant, raw);
    count += page.length;
  }
  return count;
}

export async function startOutreach(apiKey, max = Number(process.env.OUTREACH_PER_CYCLE || 5)) {
  const tenant = tenantOf(apiKey);
  const count = Math.min(max, await outreachRoom(tenant));
  if (!count) return 0; // careful: limit(0) would mean "no limit"
  const contacted = await Conversation.distinct('ndrId', { tenant });
  const due = await Ndr.find({ tenant, ndrId: { $nin: contacted } }).sort({ attemptedAt: -1 }).limit(count).lean();
  for (const ndr of due) {
    await startConversation({ apiKey, awb: ndr.awb }).catch((err) => log.warn('outreach failed', { awb: ndr.awb, error: err.message }));
  }
  return due.length;
}

// Runs fn every `ms`, never overlapping with itself.
function every(ms, name, fn) {
  let busy = false;
  const run = async () => {
    if (busy) return;
    busy = true;
    try {
      await fn();
    } catch (err) {
      log.error(`job ${name} failed`, { error: err.message });
    } finally {
      busy = false;
    }
  };
  setInterval(run, ms).unref();
  return run;
}

export function startJobs() {
  every(MINUTE, 'reminders', () => sendReminders());
  every(30_000, 'pending-writes', () => retryPendingWrites());
  const apiKey = process.env.TMS_API_KEY;
  if (!apiKey) return;
  const poll = every(Number(process.env.POLL_MINUTES || 5) * MINUTE, 'poll', async () => {
    const count = await syncNdrs(apiKey);
    const started = process.env.AUTO_OUTREACH === 'true' ? await startOutreach(apiKey) : 0;
    log.info('poll done', { ndrs: count, started });
  });
  poll();
}
