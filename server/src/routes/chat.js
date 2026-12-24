// The customer's WhatsApp-style chat. The unguessable token in the link is the login.
import { Router } from 'express';
import { Conversation, Message } from '../models/index.js';
import { customerMessage, NotFound } from '../services/conversations.js';
import { badRequest, route } from './util.js';

export const chatRoutes = Router();

const find = async (token) => {
  const conv = await Conversation.findOne({ token });
  if (!conv) throw new NotFound('Unknown chat link');
  return conv;
};

chatRoutes.get('/:token', route(async (req, res) => {
  const conv = await find(req.params.token);
  const messages = await Message.find({ conversationId: conv._id }).sort({ createdAt: 1, _id: 1 }).lean();
  res.json({
    brand: conv.brand,
    language: conv.language,
    messages: messages.map((m) => ({ id: m._id, from: m.from, text: m.text, at: m.createdAt })),
  });
}));

chatRoutes.post('/:token/messages', route(async (req, res) => {
  const text = String(req.body?.text ?? '').trim();
  if (!text) throw badRequest('text is required');
  const conv = await find(req.params.token);
  res.json({ messages: await customerMessage(conv._id, text.slice(0, 1000)) });
}));
