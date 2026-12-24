import test from 'node:test';
import assert from 'node:assert/strict';
import { respond } from '../src/agent/engine.js';
import { classify } from '../src/agent/classify/index.js';
import { extractAddress } from '../src/agent/extract.js';
import { maskPII, looksLikeAddress } from '../src/agent/mask.js';
import { TEMPLATES } from '../src/agent/templates.js';

const monday = new Date('2026-12-21T03:30:00Z'); // 09:00 IST
function chat({ now = monday, status = 'NDR', pincodeOk = true, brand, writeStatus = 'done' } = {}) {
  const conv = { status: 'open', language: 'en', stage: null, pending: null, outcome: null, unclearCount: 0 };
  const writes = [];
  const deps = {
    classify,
    write: async (action, payload) => (writes.push({ action, payload }), { status: writeStatus, result: { payment_link: 'https://pay/x' } }),
    checkPincode: async () => ({ valid: true, serviceable: pincodeOk }),
    shipmentStatus: async () => ({ status }),
    optOut: async () => writes.push({ action: 'optout' }),
    note: async () => {},
  };
  const ndr = { codAmount: 500, paymentMode: 'COD', address: { city: 'Pune' } };
  return { conv, writes, say: (text) => respond({ conv, ndr, brand, text, deps, now }) };
}

test('asks for the missing slot, then confirms, then writes', async () => {
  const c = chat();
  assert.match((await c.say('come tomorrow'))[0], /which time/);
  assert.match((await c.say('evening'))[0], /confirm/i);
  assert.equal(c.writes.length, 0, 'nothing is written before the customer says yes');
  await c.say('yes');
  assert.deepEqual(c.writes, [{ action: 'reattempt', payload: { date: '2026-12-22', slot: 'evening', note: 'booked by customer on chat' } }]);
});

test('Sunday is never booked: offers another day and waits for a yes', async () => {
  const c = chat({ now: new Date('2026-12-26T03:30:00Z') }); // Saturday
  assert.match((await c.say('tomorrow morning'))[0], /cannot/);
  await c.say('ok');
  assert.equal(c.writes[0].payload.date, '2026-12-28');
});

test('a date outside the 3 day window is not booked as asked', async () => {
  const c = chat();
  assert.match((await c.say('next week morning'))[0], /cannot/);
});

test('pincode that is not serviceable is refused', async () => {
  const c = chat({ pincodeOk: false });
  assert.match((await c.say('Flat 3, Lake Road, near Metro, 999999'))[0], /do not deliver/);
  await c.say('yes');
  assert.equal(c.writes.length, 0);
});

test('address collected over several messages', async () => {
  const c = chat();
  assert.match((await c.say('the address is wrong'))[0], /full address/);
  assert.match((await c.say('Lake View Apartments, MG Road'))[0], /house/i);
  assert.match((await c.say('Flat 9, MG Road'))[0], /pincode/i);
  assert.match((await c.say('411001'))[0], /landmark/i);
  await c.say('near Big Bazaar');
  await c.say('yes');
  assert.equal(c.writes[0].action, 'address');
  assert.equal(c.writes[0].payload.pincode, '411001');
  assert.equal(c.writes[0].payload.landmark, 'Big Bazaar');
});

test('STOP opts out once and the bot stays silent afterwards', async () => {
  const c = chat();
  assert.equal((await c.say('STOP')).length, 1);
  assert.deepEqual(await c.say('tomorrow evening'), []);
  assert.equal(c.writes.length, 1);
});

test('"stop wasting my time" is abuse, not an opt-out', async () => {
  const c = chat();
  await c.say('You are useless, stop wasting my time');
  assert.equal(c.conv.status, 'closed');
  assert.equal(c.writes.length, 0);
});

test('insisting "not ordered" marks RTO', async () => {
  const c = chat();
  await c.say('I never ordered this');
  await c.say('I told you, I never ordered this');
  assert.equal(c.writes[0].action, 'rto');
});

test('a returned shipment is not re-booked', async () => {
  const c = chat({ status: 'RTO_CONFIRMED' });
  await c.say('tomorrow evening');
  await c.say('yes');
  assert.equal(c.writes.length, 0);
  assert.equal(c.conv.status, 'handoff');
});

test('brand rules: an action the brand does not allow goes to ops', async () => {
  const c = chat({ brand: { allowedActions: ['reattempt'] } });
  await c.say('I will pay by UPI');
  assert.equal(c.conv.status, 'handoff');
  assert.equal(c.writes.length, 0);
});

test('slow TMS: does not claim success', async () => {
  const c = chat({ writeStatus: 'pending' });
  await c.say('tomorrow evening');
  assert.match((await c.say('yes'))[0], /shortly/);
});

test('replies follow the customer language', async () => {
  const c = chat();
  assert.match((await c.say('कल शाम को'))[0], /पुष्टि/);
  assert.match((await c.say('நாளை மாலை'))[0], /உறுதி/);
});

test('no template promises money off', () => {
  const promise = /(you (will )?get|we (will|can) (give|offer)|₹\d+ off|free delivery|milega.*(discount|refund))/i;
  for (const [lang, set] of Object.entries(TEMPLATES)) {
    for (const [key, text] of Object.entries(set)) {
      assert.doesNotMatch(text, promise, `${lang}.${key}`);
      if (key !== 'noPromise') assert.doesNotMatch(text, /discount|refund|छूट|रिफंड|தள்ளுபடி|ரீஃபண்ட்/i, `${lang}.${key}`);
    }
  }
});

test('PII is masked', () => {
  const masked = maskPII('Anita Verma 9000011111 +91 90000 11111 pin 400013 a@b.com', { names: ['Anita Verma'] });
  assert.doesNotMatch(masked, /Anita|Verma|9000011|90000|400013|a@b/);
  assert.ok(looksLikeAddress('Flat 302, Sector 21'));
});

test('address lead-ins are stripped', () => {
  assert.equal(extractAddress('mera address hai 7/14 Shastri Nagar, mandir ke pass, 302016').line1, '7/14 Shastri Nagar');
  assert.equal(extractAddress('The address is wrong. It is Flat 2, A Road, 400001').line1, 'Flat 2, A Road');
});

test('words asking for the change are not part of the new address', () => {
  for (const [message, line1] of [
    ['Kindly deliver here instead: 4 Elm Court, MG Road, 400001', '4 Elm Court, MG Road'],
    ['pata badlo, 17 Gokul Dham, 400001', '17 Gokul Dham'],
    ['address update karo, 17 Gokul Dham, 400001', '17 Gokul Dham'],
  ]) assert.equal(extractAddress(message).line1, line1);
});
