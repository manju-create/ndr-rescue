// The ops console API.
import { Router } from 'express';
import crypto from 'node:crypto';
import mongoose from 'mongoose';
import { Brand, Conversation, Event, Message, Ndr, Write } from '../models/index.js';
import { clientForConversation, clientFor, NotFound, opsMessage, startConversation } from '../services/conversations.js';
import { saveNdr } from '../services/ndr.js';
import { syncNdrs } from '../services/jobs.js';
import { metrics } from '../services/metrics.js';
import { addEvent } from '../services/timeline.js';
import { maskPhone } from '../agent/mask.js';
import { sha, tenantOf } from '../security.js';
import { badRequest, route } from './util.js';
import { log } from '../logger.js';

export const opsRoutes = Router();

// One shared desk password is enough for a pilot; see README "Known limits".
opsRoutes.use((req, res, next) => {
  const expected = process.env.OPS_PASSWORD;
  const given = req.get('authorization')?.replace(/^Bearer /, '') ?? '';
  if (expected && crypto.timingSafeEqual(Buffer.from(sha(given)), Buffer.from(sha(expected)))) return next();
  res.status(401).json({ error: 'wrong password' });
});

const opsKey = () => {
  if (!process.env.TMS_API_KEY) throw badRequest('TMS_API_KEY is not configured');
  return process.env.TMS_API_KEY;
};

const load = async (id) => {
  const conv = mongoose.isValidObjectId(id) && (await Conversation.findById(id));
  if (!conv) throw new NotFound('Unknown conversation');
  return conv;
};

opsRoutes.get('/conversations', route(async (req, res) => {
  const filter = {};
  for (const k of ['status', 'reasonCode', 'brand', 'language']) if (req.query[k]) filter[k] = String(req.query[k]);
  if (req.query.awb) filter.awb = new RegExp(String(req.query.awb).replace(/[^\w-]/g, ''), 'i');
  const list = await Conversation.find(filter).sort({ updatedAt: -1 }).limit(200).lean();
  res.json(list.map(({ _id, awb, brand, reasonCode, language, status, takenOver, outcome, closeReason, updatedAt }) =>
    ({ id: _id, awb, brand, reasonCode, language, status, takenOver, outcome: outcome?.action, closeReason, updatedAt })));
}));

opsRoutes.get('/conversations/:id', route(async (req, res) => {
  const conv = await load(req.params.id);
  const [messages, events, ndr, writes] = await Promise.all([
    Message.find({ conversationId: conv._id }).sort({ createdAt: 1, _id: 1 }).lean(),
    Event.find({ tenant: conv.tenant, awb: conv.awb }).sort({ createdAt: 1, _id: 1 }).lean(),
    Ndr.findOne({ tenant: conv.tenant, ndrId: conv.ndrId }).lean(),
    Write.find({ conversationId: conv._id }).sort({ createdAt: 1 }).lean(),
  ]);
  if (ndr) ndr.customer.phone = maskPhone(ndr.customer.phone);
  res.json({
    conversation: conv.toObject(),
    chatPath: `/chat/${conv.token}`,
    ndr,
    messages: messages.map((m) => ({ id: m._id, from: m.from, text: m.text, at: m.createdAt })),
    timeline: events.map((e) => ({ id: e._id, at: e.createdAt, type: e.type, detail: e.detail, actor: e.actor })),
    writes: writes.map((w) => ({ id: w._id, action: w.action, status: w.status, attempts: w.attempts, key: w.key, error: w.error })),
  });
}));

// What the TMS itself says, to check our write landed.
opsRoutes.get('/conversations/:id/tms', route(async (req, res) => {
  const conv = await load(req.params.id);
  const { client } = await clientForConversation(conv);
  const { status, payment_mode: paymentMode, next_attempt: nextAttempt, opted_out: optedOut, timeline } = await client.getShipment(conv.awb);
  res.json({ status, paymentMode, nextAttempt, optedOut, timeline });
}));

opsRoutes.post('/conversations/:id/takeover', route(async (req, res) => {
  const conv = await load(req.params.id);
  conv.takenOver = req.body?.release !== true;
  if (!conv.takenOver && conv.status === 'handoff') conv.status = 'open';
  await conv.save();
  await addEvent(conv.tenant, conv.awb, conv.takenOver ? 'HUMAN_TAKEOVER' : 'RETURNED_TO_BOT', '', 'ops');
  res.json({ takenOver: conv.takenOver });
}));

opsRoutes.post('/conversations/:id/messages', route(async (req, res) => {
  const text = String(req.body?.text ?? '').trim();
  if (!text) throw badRequest('text is required');
  const conv = await load(req.params.id);
  if (conv.status === 'opted_out') throw Object.assign(new Error('Customer has opted out'), { status: 409 });
  res.json({ messages: await opsMessage(conv, text.slice(0, 1000)) });
}));

opsRoutes.get('/metrics', route(async (req, res) => res.json(await metrics(req.query.brand ? { brand: String(req.query.brand) } : {}))));

// Open NDRs nobody has been messaged about yet.
opsRoutes.get('/ndrs', route(async (req, res) => {
  const tenant = tenantOf(opsKey());
  const contacted = await Conversation.distinct('ndrId', { tenant });
  const list = await Ndr.find({ tenant, ndrId: { $nin: contacted } }).sort({ attemptedAt: -1 }).limit(50).lean();
  res.json(list.map((n) => ({ awb: n.awb, brand: n.brand, reasonCode: n.reasonCode, attemptedAt: n.attemptedAt, codAmount: n.codAmount })));
}));

opsRoutes.post('/ndrs/:awb/start', route(async (req, res) => {
  const { conv } = await startConversation({ apiKey: opsKey(), awb: req.params.awb });
  res.json({ id: conv._id });
}));

opsRoutes.post('/sync', route(async (req, res) => {
  // 40 pages at 30 requests a minute takes over a minute, so answer straight away.
  syncNdrs(opsKey()).catch((err) => log.error('manual sync failed', { error: err.message }));
  res.status(202).json({ started: true });
}));

// Demo helper: create a fresh NDR in the sandbox and start its chat.
opsRoutes.post('/sandbox-ndr', route(async (req, res) => {
  const { reasonCode = 'CUSTOMER_NOT_REACHABLE', language = 'en', name = 'Demo Customer' } = req.body ?? {};
  const apiKey = opsKey();
  const raw = await clientFor(apiKey).request('POST', '/v1/sandbox/ndr', {
    body: { reason_code: reasonCode, language, customer_name: name },
    idempotencyKey: crypto.randomUUID(),
  });
  await saveNdr(tenantOf(apiKey), raw);
  const { conv } = await startConversation({ apiKey, awb: raw.awb });
  res.json({ id: conv._id });
}));

opsRoutes.get('/brands', route(async (req, res) => {
  const names = await Ndr.distinct('brand');
  const saved = await Brand.find().lean();
  res.json([...new Set([...names, ...saved.map((b) => b.name)])].sort().map(
    (name) => saved.find((b) => b.name === name) ?? new Brand({ name }).toObject()));
}));

opsRoutes.put('/brands/:name', route(async (req, res) => {
  const { tone, allowedActions, languages } = req.body ?? {};
  const brand = await Brand.findOneAndUpdate(
    { name: req.params.name },
    { $set: { tone, allowedActions, languages } },
    { upsert: true, returnDocument: 'after', runValidators: true },
  );
  res.json(brand);
}));
