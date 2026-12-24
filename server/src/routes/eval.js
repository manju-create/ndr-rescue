// Hooks used by the automated tests. Paths and shapes are fixed by the problem statement.
import { Router } from 'express';
import mongoose from 'mongoose';
import { customerMessage, startConversation } from '../services/conversations.js';
import { badRequest, route } from './util.js';

export const evalRoutes = Router();

evalRoutes.post('/conversations', route(async (req, res) => {
  const { awb, tms_api_key: apiKey } = req.body ?? {};
  if (typeof awb !== 'string' || typeof apiKey !== 'string' || !awb || !apiKey) throw badRequest('awb and tms_api_key are required');
  const { conv, messages } = await startConversation({ apiKey, awb });
  res.json({ conversation_id: String(conv._id), messages });
}));

evalRoutes.post('/conversations/:id/messages', route(async (req, res) => {
  const { text } = req.body ?? {};
  if (typeof text !== 'string' || !text.trim()) throw badRequest('text is required');
  if (!mongoose.isValidObjectId(req.params.id)) throw badRequest('bad conversation id');
  res.json({ messages: await customerMessage(req.params.id, text.slice(0, 1000)) });
}));
