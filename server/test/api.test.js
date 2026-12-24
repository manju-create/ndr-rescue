// End to end: eval hooks -> agent -> TMS write-back, against a flaky fake TMS and a real MongoDB.
import test from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import { startFakeTms } from './fakeTms.js';

const ndr = (i, extra = {}) => ({
  ndr_id: `N${i}`, awb: `AWB${i}`, brand: 'boAt', reason_code: 'CUSTOMER_NOT_REACHABLE', attempt_no: 1,
  attempted_at: new Date().toISOString(), payment_mode: 'COD', cod_amount: 599,
  customer: { name: 'Asha Rao', phone: `900000000${i}`, preferred_language: null },
  address: { line1: '1, A Road', city: 'Pune', pincode: '411001' }, items: [{ sku: 'S', name: 'Kurta', qty: 1 }], ...extra,
});

let tms;
let server;
let base;
let jobs;
let models;
test.before(async () => {
  tms = await startFakeTms({ ndrs: [1, 2, 3, 4, 5].map((i) => ndr(i)) });
  Object.assign(process.env, { TMS_BASE_URL: tms.url, ENABLE_EVAL_HOOKS: 'true', OPS_PASSWORD: 'pw' });
  const { createApp } = await import('../src/app.js');
  jobs = await import('../src/services/jobs.js');
  models = await import('../src/models/index.js');
  await mongoose.connect('mongodb://127.0.0.1:27017/ndr_test_api');
  await mongoose.connection.dropDatabase();
  await Promise.all(Object.values(mongoose.models).map((m) => m.init()));
  server = createApp().listen(0);
  base = `http://127.0.0.1:${server.address().port}`;
});
test.after(async () => {
  server.closeAllConnections();
  server.close();
  await tms.close();
  await mongoose.disconnect();
});

const post = async (path, body, headers = {}) => {
  const res = await fetch(base + path, { method: 'POST', headers: { 'content-type': 'application/json', ...headers }, body: JSON.stringify(body) });
  return { status: res.status, body: await res.json() };
};
const start = async (awb) => (await post('/api/eval/conversations', { awb, tms_api_key: 'key-A' })).body;
const say = async (id, text) => (await post(`/api/eval/conversations/${id}/messages`, { text })).body.messages;
const events = (awb) => (tms.state.shipments.get(awb)?.timeline ?? []).map((e) => e.event);

test('reschedule is written exactly once even when the response is lost', async () => {
  const c = await start('AWB1');
  assert.equal(c.messages.length, 1);
  await say(c.conversation_id, 'tomorrow evening please');
  tms.state.faults.push({ match: /reattempt/, mode: 'lose-response' });
  const [reply] = await say(c.conversation_id, 'yes');
  assert.match(reply.text, /Done|booked|cannot|Sorry/);
  await say(c.conversation_id, 'yes');
  assert.deepEqual(events('AWB1'), ['REATTEMPT_SCHEDULED']);
});

test('STOP calls opt-out and no later conversation messages that customer', async () => {
  const c = await start('AWB2');
  assert.equal((await say(c.conversation_id, 'STOP')).length, 1);
  assert.deepEqual(await say(c.conversation_id, 'hello'), []);
  assert.deepEqual(events('AWB2'), ['CUSTOMER_OPTED_OUT']);
  assert.deepEqual((await start('AWB2')).messages, []);
});

test('one reminder, then hand to ops', async () => {
  const c = await start('AWB3');
  const later = (h) => new Date(Date.now() + h * 3600_000);
  await jobs.sendReminders(later(3), 120);
  await jobs.sendReminders(later(3.1), 120);
  await jobs.sendReminders(later(6), 120);
  await jobs.sendReminders(later(9), 120);
  assert.equal(await models.Message.countDocuments({ conversationId: c.conversation_id }), 2);
  assert.equal((await models.Conversation.findById(c.conversation_id)).status, 'handoff');
});

test('ops needs the password; takeover silences the bot; phone is masked', async () => {
  const c = await start('AWB4');
  assert.equal((await post(`/api/ops/conversations/${c.conversation_id}/takeover`, {})).status, 401);
  const auth = { authorization: 'Bearer pw' };
  await post(`/api/ops/conversations/${c.conversation_id}/takeover`, {}, auth);
  assert.deepEqual(await say(c.conversation_id, 'tomorrow evening'), []);
  await post(`/api/ops/conversations/${c.conversation_id}/messages`, { text: 'Hello from the desk' }, auth);
  const detail = await (await fetch(`${base}/api/ops/conversations/${c.conversation_id}`, { headers: auth })).json();
  assert.equal(detail.ndr.customer.phone, 'XXXXXX0004');
  assert.equal(detail.messages.at(-1).from, 'ops');
  assert.ok(detail.timeline.some((e) => e.type === 'HUMAN_TAKEOVER'));
  assert.ok(!('apiKeyEnc' in detail.conversation));
  const m = await (await fetch(`${base}/api/ops/metrics`, { headers: auth })).json();
  assert.ok(m.contacted >= 3 && m.rescued === 1);
});

test('the timeline starts with the failed delivery, listed once', async () => {
  await start('AWB5');
  await start('AWB5');
  const events = await models.Event.find({ awb: 'AWB5' }).sort({ createdAt: 1, _id: 1 });
  assert.equal(events[0].type, 'DELIVERY_FAILED');
  assert.equal(events.filter((e) => e.type === 'DELIVERY_FAILED').length, 1);
});

test('new NDRs get a chat automatically, up to the limit', async () => {
  await jobs.syncNdrs('key-auto');
  process.env.OUTREACH_LIMIT = '3';
  assert.equal(await jobs.startOutreach('key-auto', 2), 2);
  assert.equal(await jobs.startOutreach('key-auto', 2), 1);
  assert.equal(await jobs.startOutreach('key-auto', 2), 0);
  delete process.env.OUTREACH_LIMIT;
});

test('unknown AWB and missing fields are rejected', async () => {
  assert.equal((await post('/api/eval/conversations', { awb: 'NOPE', tms_api_key: 'key-A' })).status, 404);
  assert.equal((await post('/api/eval/conversations', {})).status, 400);
});
