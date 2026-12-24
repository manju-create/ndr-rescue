import { Write } from '../models/index.js';
import { encrypt, sha } from '../security.js';
import { addEvent } from './timeline.js';
import { log } from '../logger.js';

const ACTIONS = {
  reattempt: { send: (c, awb, p, key) => c.reattempt(awb, p, key), event: 'REATTEMPT_SCHEDULED' },
  address: { send: (c, awb, p, key) => c.updateAddress(awb, p, key), event: 'ADDRESS_UPDATED' },
  prepaid: { send: (c, awb, p, key) => c.switchToPrepaid(awb, key), event: 'PAYMENT_LINK_SENT' },
  rto: { send: (c, awb, p, key) => c.confirmRto(awb, p, key), event: 'RTO_CONFIRMED' },
  optout: { send: (c, awb, p, key) => c.optOut(awb, key), event: 'CUSTOMER_OPTED_OUT' },
};

// Stable JSON so the same payload always hashes the same way.
const stable = (o) => JSON.stringify(o, Object.keys(o ?? {}).sort());

// One write at a time per shipment (we run a single server instance).
const locks = new Map();
async function withLock(id, fn) {
  const before = locks.get(id) ?? Promise.resolve();
  const run = before.catch(() => {}).then(fn);
  locks.set(id, run);
  try {
    return await run;
  } finally {
    if (locks.get(id) === run) locks.delete(id);
  }
}

// Decides which intent (and so which Idempotency-Key) this request belongs to.
// Same payload as the latest intent  -> same write, same key (no double booking).
// Different payload                  -> new key. The counter makes "A, then B,
//                                       then A again" a third write, not a repeat of A.
async function intentFor({ tenant, apiKey, awb, ndrId, action, payload, conversationId }) {
  const payloadHash = sha(stable(payload));
  const latest = await Write.findOne({ tenant, awb, action }).sort({ createdAt: -1, _id: -1 });
  if (latest && latest.payloadHash === payloadHash && latest.ndrId === ndrId && latest.status !== 'failed') return latest;
  const n = await Write.countDocuments({ tenant, awb, action });
  const key = `ndr-${sha([tenant, awb, ndrId, action, payloadHash, n].join('|')).slice(0, 32)}`;
  return Write.create({ key, tenant, apiKeyEnc: encrypt(apiKey), awb, ndrId, action, payload, payloadHash, conversationId });
}

// Did a write whose response we lost actually happen? Ask the shipment timeline.
async function appliedInTms(client, intent) {
  const shipment = await client.getShipment(intent.awb);
  const since = intent.createdAt.getTime() - 60_000; // allow for clock drift
  return shipment.timeline.some(
    (e) =>
      e.event === ACTIONS[intent.action].event &&
      new Date(e.at).getTime() >= since &&
      (intent.action !== 'reattempt' || e.detail?.startsWith(`${intent.payload.date} ${intent.payload.slot}`)),
  );
}

export async function sendIntent(client, intent, actor = 'bot') {
  intent.attempts += 1;
  try {
    intent.result = await ACTIONS[intent.action].send(client, intent.awb, intent.payload, intent.key);
    intent.status = 'done';
  } catch (err) {
    intent.error = err.message;
    if (!err.ambiguous) {
      intent.status = 'failed'; // the TMS rejected it; retrying cannot help
    } else if (await appliedInTms(client, intent).catch(() => false)) {
      intent.status = 'done';
    } // else stays pending and the background job retries with the same key
  }
  await intent.save();
  const label = ACTIONS[intent.action].event;
  if (intent.status === 'done') await addEvent(intent.tenant, intent.awb, label, describe(intent), actor);
  else await addEvent(intent.tenant, intent.awb, `${label}_${intent.status.toUpperCase()}`, intent.error, actor);
  log.info('tms write', { awb: intent.awb, action: intent.action, status: intent.status });
  return { status: intent.status, result: intent.result, error: intent.error };
}

const describe = ({ action, payload, result }) => {
  if (action === 'reattempt') return `${payload.date} ${payload.slot}`;
  if (action === 'address') return 'new delivery address saved'; // no address text in the timeline
  if (action === 'prepaid') return result?.payment_link ?? 'payment link sent';
  if (action === 'rto') return payload.reason;
  return '';
};

export function writeToTms({ client, actor, ...request }) {
  return withLock(`${request.tenant}:${request.awb}`, async () => {
    const intent = await intentFor(request);
    if (intent.status === 'done') return { status: 'done', result: intent.result, duplicate: true };
    return sendIntent(client, intent, actor);
  });
}
