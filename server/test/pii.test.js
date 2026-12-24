// Proves what leaves the server: every request body to the LLM is captured and searched.
import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { classify, textForLlm } from '../src/agent/classify/index.js';

const ndr = {
  reasonCode: 'CUSTOMER_NOT_REACHABLE',
  customer: { name: 'Kavitha Raman', phone: '9000012345' },
  address: { line1: '108, Lotus Meadows', pincode: '411045' },
};
const SECRETS = ['Kavitha', 'Raman', '9000012345', '90000 12345', '९००००१२३४५', 'Lotus', 'Meadows', '411045', 'Rose', 'Baner',
  'Shivaji', 'शिवाजी', 'காந்தி', 'Sundar', 'सुनीता', 'முருகன்', 'kavi@okbank', 'kavitha@example.com'];
const MESSAGES = [
  'This is Kavitha Raman, call 9000012345 and come tomorrow',
  'my number is +91 90000 12345, deliver in the evening',
  'मेरा नंबर ९००००१२३४५ है, कल आइए',
  'my name is Sundar, send it tomorrow',
  'मेरा नाम सुनीता है, कल भेजिए',
  'என் பெயர் முருகன், நாளை வாங்க',
  'pay link to kavi@okbank or kavitha@example.com',
  'leave it at Lotus Meadows tomorrow',
  'My address is 5 Rose Villa, Baner, 411045',
  'deliver to 22 Shivaji Nagar',
  'पता: मकान 4, शिवाजी गली',
  '7, காந்தி தெரு, சென்னை',
  'come to 3rd floor, Rose Residency, behind the school',
  '12, 4th main, Baner, Pune',
];

let server;
const bodies = [];
test.before(async () => {
  server = http.createServer((req, res) => {
    let body = '';
    req.on('data', (c) => (body += c));
    req.on('end', () => {
      bodies.push(body);
      res.setHeader('content-type', 'application/json');
      res.end(JSON.stringify({ choices: [{ message: { content: '{"intent":"unclear"}' } }], usage: {} }));
    });
  }).listen(0);
  process.env.LLM_API_KEY = 'test';
  process.env.LLM_BASE_URL = `http://127.0.0.1:${server.address().port}`;
});
test.after(() => {
  delete process.env.LLM_API_KEY;
  server.close();
});

test('no name, phone number or address reaches the LLM', async () => {
  for (const message of MESSAGES) await classify(message, { ndr, conv: { stage: null } });
  assert.ok(bodies.length >= 6, 'the test must actually exercise the LLM call');
  const sent = bodies.join('\n');
  for (const secret of SECRETS) assert.ok(!sent.includes(secret), `leaked: ${secret}`);
});

test('nothing is sent while we are collecting an address', async () => {
  const before = bodies.length;
  await classify('Gulmohar, third one past the tank', { ndr, conv: { stage: 'address' } });
  assert.equal(bodies.length, before);
});

test('STOP and a plain yes never need the LLM', async () => {
  const before = bodies.length;
  await classify('STOP', { ndr });
  await classify('haan sahi hai', { ndr });
  assert.equal(bodies.length, before);
});

test('masking keeps the meaning the classifier needs', () => {
  assert.equal(textForLlm('Kavitha here, come tomorrow 5 pm', { ndr }), '[NAME] here, come tomorrow 5 pm');
});

test('falls back to the rules when the LLM errors, times out or talks nonsense', async () => {
  const url = process.env.LLM_BASE_URL;
  const answers = [
    (res) => res.writeHead(500).end(),
    (res) => res.end(JSON.stringify({ choices: [{ message: { content: 'sure!' } }] })),
    () => {}, // never answers
  ];
  process.env.LLM_TIMEOUT_MS = '100';
  for (const answer of answers) {
    const broken = http.createServer((req, res) => answer(res)).listen(0);
    process.env.LLM_BASE_URL = `http://127.0.0.1:${broken.address().port}`;
    const heard = await classify('tomorrow evening', { ndr });
    assert.equal(heard.source, 'rules-fallback');
    assert.deepEqual([heard.intent, heard.dayOffset, heard.slot], ['reschedule', 1, 'evening']);
    broken.closeAllConnections();
    broken.close();
  }
  process.env.LLM_BASE_URL = url;
  delete process.env.LLM_TIMEOUT_MS;
});
