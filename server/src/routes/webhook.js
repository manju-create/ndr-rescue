import { Router } from 'express';
import { startConversation, clientFor, outreachRoom } from '../services/conversations.js';
import { saveNdr } from '../services/ndr.js';
import { Conversation } from '../models/index.js';
import { sha, tenantOf } from '../security.js';
import { log } from '../logger.js';
import { route } from './util.js';

export const webhookRoutes = Router();

// The URL registered with the TMS carries this secret, so strangers cannot post to it.
export const webhookSecret = () => sha(`webhook:${process.env.APP_SECRET || 'dev-only-secret'}`).slice(0, 24);

webhookRoutes.post('/tms/:secret', route(async (req, res) => {
  if (req.params.secret !== webhookSecret() || !process.env.TMS_API_KEY) return res.sendStatus(404);
  const awb = req.body?.awb ?? req.body?.data?.awb ?? req.body?.ndr?.awb;
  res.sendStatus(202); // answer fast, work afterwards
  if (typeof awb !== 'string') return;
  try {
    const apiKey = process.env.TMS_API_KEY;
    const tenant = tenantOf(apiKey);
    // Only the AWB is taken from the payload; the event itself is read from the TMS.
    const raw = await clientFor(apiKey).getNdr(awb);
    if (!raw) return;
    await saveNdr(tenant, raw);
    const known = await Conversation.exists({ tenant, ndrId: raw.ndr_id });
    if (!known && process.env.AUTO_OUTREACH === 'true' && (await outreachRoom(tenant))) await startConversation({ apiKey, awb });
  } catch (err) {
    log.warn('webhook handling failed', { awb, error: err.message });
  }
}));
