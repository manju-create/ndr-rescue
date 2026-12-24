import test from 'node:test';
import assert from 'node:assert/strict';
import { createTmsClient } from '../src/tms/client.js';
import { createRateLimiter } from '../src/tms/rateLimiter.js';
import { startFakeTms } from './fakeTms.js';

const ndrs = Array.from({ length: 120 }, (_, i) => ({ ndr_id: `N${i}`, awb: `A${i}` }));

async function setup(options = {}) {
  const tms = await startFakeTms({ ndrs });
  const client = createTmsClient({
    apiKey: 'k',
    baseUrl: tms.url,
    limiter: createRateLimiter({ limit: 1000 }),
    sleep: async () => {},
    ...options,
  });
  return { tms, client };
}
const timeline = (tms, awb) => tms.state.shipments.get(awb).timeline;

test('walks every page', async () => {
  const { tms, client } = await setup();
  const seen = [];
  for await (const page of client.ndrPages()) seen.push(...page);
  assert.equal(seen.length, 120);
  assert.equal(tms.state.calls.length, 3);
  await tms.close();
});

test('retries 500 and 429', async () => {
  const { tms, client } = await setup();
  tms.state.faults.push({ match: /shipments/, mode: '500' }, { match: /shipments/, mode: '429' });
  assert.equal((await client.getShipment('A1')).awb, 'A1');
  assert.equal(tms.state.calls.length, 3);
  await tms.close();
});

test('lost response after a successful write does not double-book', async () => {
  const { tms, client } = await setup();
  tms.state.faults.push({ match: /reattempt/, mode: 'lose-response' });
  const res = await client.reattempt('A1', { date: '2026-12-26', slot: 'morning' }, 'key-1');
  assert.equal(res.status, 'REATTEMPT_SCHEDULED');
  assert.equal(timeline(tms, 'A1').length, 1);
  assert.deepEqual(tms.state.calls.map((c) => c.key), ['key-1', 'key-1']);
  await tms.close();
});

test('timeout is retried', async () => {
  const { tms, client } = await setup({ timeoutMs: 100 });
  tms.state.faults.push({ match: /rto/, mode: 'timeout' });
  await client.confirmRto('A2', { reason: 'refused' }, 'key-2');
  assert.equal(timeline(tms, 'A2').length, 1);
  await tms.close();
});

test('gives up after max attempts and says the outcome is unknown', async () => {
  const { tms, client } = await setup({ maxAttempts: 2 });
  tms.state.faults.push({ match: /opt-out/, mode: '500' }, { match: /opt-out/, mode: '500' });
  await assert.rejects(client.optOut('A3', 'key-3'), { ambiguous: true, status: 500 });
  await tms.close();
});

test('does not retry a 4xx', async () => {
  const { tms, client } = await setup();
  await assert.rejects(client.request('GET', '/v1/nothing'));
  assert.equal(tms.state.calls.length, 1);
  await tms.close();
});

test('refuses a write without an idempotency key', async () => {
  const { tms, client } = await setup();
  await assert.rejects(client.reattempt('A1', {}), /Idempotency-Key/);
  await tms.close();
});

test('rate limiter holds calls over the limit and serves chat before polling', async () => {
  const limiter = createRateLimiter({ limit: 2, windowMs: 150 });
  const order = [];
  const start = Date.now();
  const call = (name, priority) => limiter.acquire(priority).then(() => order.push(name));
  await Promise.all([call('a'), call('b'), call('poll', 'low'), call('chat', 'high')]);
  assert.deepEqual(order, ['a', 'b', 'chat', 'poll']);
  assert.ok(Date.now() - start >= 140);
});
