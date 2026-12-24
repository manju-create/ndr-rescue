import test from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import { createTmsClient } from '../src/tms/client.js';
import { createRateLimiter } from '../src/tms/rateLimiter.js';
import { Write, Event } from '../src/models/index.js';
import { writeToTms } from '../src/services/writeback.js';
import { startFakeTms } from './fakeTms.js';

let tms;
let client;
test.before(async () => {
  await mongoose.connect(process.env.TEST_MONGODB_URI || 'mongodb://127.0.0.1:27017/ndr_test_writeback');
  await mongoose.connection.dropDatabase();
  await Write.init();
  tms = await startFakeTms();
  client = createTmsClient({
    apiKey: 'k', baseUrl: tms.url, maxAttempts: 2,
    limiter: createRateLimiter({ limit: 1000 }), sleep: async () => {},
  });
});
test.after(async () => {
  await tms.close();
  await mongoose.disconnect();
});

const reattempt = (awb, date, slot = 'morning') =>
  writeToTms({ client, tenant: 't', apiKey: 'k', awb, ndrId: 'N1', action: 'reattempt', payload: { date, slot } });
const booked = (awb) => tms.state.shipments.get(awb).timeline.map((e) => e.detail.split(':')[0]);

test('asking twice books once', async () => {
  await Promise.all([reattempt('W1', '2026-12-26'), reattempt('W1', '2026-12-26')]);
  assert.equal(booked('W1').length, 1);
});

test('A then B then A again is three real writes', async () => {
  await reattempt('W2', '2026-12-25');
  await reattempt('W2', '2026-12-26');
  await reattempt('W2', '2026-12-25');
  assert.deepEqual(booked('W2'), ['2026-12-25 morning', '2026-12-26 morning', '2026-12-25 morning']);
});

test('every response lost: verified from the timeline, still booked once', async () => {
  tms.state.faults.push({ match: /reattempt/, mode: 'lose-response' }, { match: /reattempt/, mode: '500' });
  const res = await reattempt('W3', '2026-12-26');
  assert.equal(res.status, 'done');
  assert.equal(booked('W3').length, 1);
});

test('TMS down: stays pending, a later retry reuses the key', async () => {
  tms.state.faults.push({ match: /reattempt/, mode: '500' }, { match: /reattempt/, mode: '500' });
  assert.equal((await reattempt('W4', '2026-12-26')).status, 'pending');
  assert.equal((await reattempt('W4', '2026-12-26')).status, 'done');
  const keys = new Set(tms.state.calls.filter((c) => c.path.includes('W4') && c.key).map((c) => c.key));
  assert.equal(keys.size, 1);
  assert.equal(await Event.countDocuments({ awb: 'W4', type: 'REATTEMPT_SCHEDULED' }), 1);
});
