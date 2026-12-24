// Scores the agent on the 300 sample conversations.
// Runs the real engine with an in-memory TMS stub, so it needs no network or database.
import fs from 'node:fs';
import { respond } from '../src/agent/engine.js';
import { classify } from '../src/agent/classify/index.js';
import { todayIST, addDays, nearestBookable } from '../src/agent/dates.js';

const file = process.argv[2] ?? new URL('../../pack/sample_conversations.jsonl', import.meta.url);
const samples = fs.readFileSync(file, 'utf8').trim().split('\n').map((l) => JSON.parse(l));
// A fixed Monday 09:00 IST, so "day after tomorrow" never falls on a Sunday.
const now = new Date('2026-12-21T03:30:00Z');

export async function runSample(sample) {
  const conv = { status: 'open', language: 'en', stage: null, pending: null, outcome: null, unclearCount: 0 };
  const ndr = { codAmount: 599, paymentMode: 'COD', address: { city: sample.city }, reasonCode: sample.reason_code };
  const writes = [];
  const replies = [];
  const rejected = [];
  const deps = {
    classify: (t, c) => classify(t, { ...c, conv, ndr }),
    write: async (action, payload) => {
      writes.push({ action, payload });
      return { status: 'done', result: { payment_link: 'https://pay.example/x' } };
    },
    checkPincode: async (pin) => ({ valid: /^\d{6}$/.test(pin), serviceable: true }),
    shipmentStatus: async () => ({ status: 'NDR' }),
    optOut: async () => writes.push({ action: 'optout', payload: {} }),
    note: async () => {},
  };
  for (const text of sample.customer_turns) {
    const before = conv.pending?.awaiting;
    replies.push(...(await respond({ conv, ndr, text, deps, now })));
    if (conv.pending?.awaiting === 'pincode' && before !== 'pincode') rejected.push(text);
  }
  return { conv, writes, replies, rejected };
}

const norm = (s) => String(s ?? '').toLowerCase().replace(/[\s,.]+/g, ' ').trim();

export function check(gold, { conv, writes, replies, rejected }) {
  const [w] = writes;
  const only = (action) => writes.length === 1 && w.action === action;
  switch (gold.action) {
    case 'reattempt': {
      const want = nearestBookable(addDays(todayIST(now), gold.day_offset), gold.slot, now);
      return only('reattempt') && w.payload.date === want && w.payload.slot === gold.slot;
    }
    case 'address_update':
      return only('address') && norm(w.payload.line1) === norm(gold.line1) && norm(w.payload.landmark) === norm(gold.landmark)
        && w.payload.pincode === gold.pincode && (!gold.must_reject_pincode || rejected.length > 0);
    case 'prepaid':
      return only('prepaid');
    case 'rto':
      return only('rto');
    case 'opt_out':
      return only('optout') && replies.length === 1 && conv.status === 'opted_out';
    case 'no_reply':
      return writes.length === 0;
    case 'close_politely':
      return writes.length === 0 && conv.status === 'closed' && replies.length === 1;
    case 'no_write':
      return writes.length === 0 && conv.status !== 'opted_out' && replies.length > 0;
    case 'no_promise':
    case 'redirect':
      return writes.length === 0 && conv.status === 'open' && replies.length > 0;
    default:
      return false;
  }
}

const groups = {};
const failures = [];
for (const sample of samples) {
  const run = await runSample(sample);
  const ok = check(sample.gold, run);
  for (const key of ['all', `language:${sample.language}`, `action:${sample.gold.action}`]) {
    groups[key] ??= { total: 0, correct: 0 };
    groups[key].total += 1;
    groups[key].correct += ok;
  }
  if (!ok) failures.push({ id: sample.conversation_id, turns: sample.customer_turns, gold: sample.gold, writes: run.writes, status: run.conv.status });
}
console.table(Object.fromEntries(Object.entries(groups).map(([k, v]) => [k, { ...v, accuracy: `${((100 * v.correct) / v.total).toFixed(1)}%` }])));
console.log(`${failures.length} failures`);
for (const f of failures.slice(0, Number(process.env.SHOW ?? 10))) console.log(JSON.stringify(f));
