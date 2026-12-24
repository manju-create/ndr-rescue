import { NotFound } from '../services/conversations.js';
import { TmsError } from '../tms/client.js';
import { log } from '../logger.js';

export const badRequest = (message) => Object.assign(new Error(message), { status: 400 });

export const route = (handler) => (req, res, next) => handler(req, res).catch(next);

export function errorHandler(err, req, res, next) {
  let status = err.status ?? err.statusCode ?? 500;
  if (err instanceof NotFound) status = 404;
  if (err instanceof TmsError) status = err.status === 401 ? 401 : 502;
  if (status >= 500) log.error('request failed', { path: req.route?.path, error: err.message });
  res.status(status).json({ error: status >= 500 && !(err instanceof TmsError) ? 'internal error' : err.message });
}
