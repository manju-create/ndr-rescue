import express from 'express';
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';
import mongoose from 'mongoose';
import { evalRoutes } from './routes/eval.js';
import { chatRoutes } from './routes/chat.js';
import { opsRoutes } from './routes/ops.js';
import { webhookRoutes } from './routes/webhook.js';
import { errorHandler } from './routes/util.js';

export function createApp() {
  const app = express();
  app.disable('x-powered-by');
  app.use(express.json({ limit: '50kb' }));

  app.get('/api/health', (req, res) => res.json({ ok: mongoose.connection.readyState === 1 }));
  if (process.env.ENABLE_EVAL_HOOKS === 'true') app.use('/api/eval', evalRoutes);
  app.use('/api/chat', chatRoutes);
  app.use('/api/ops', opsRoutes);
  app.use('/api/webhooks', webhookRoutes);
  app.use('/api', (req, res) => res.status(404).json({ error: 'not found' }));

  // The built React app (console and customer chat).
  const dist = fileURLToPath(new URL('../../client/dist', import.meta.url));
  if (fs.existsSync(dist)) {
    app.use(express.static(dist));
    // Any other path (e.g. /chat/:token) is handled by React.
    app.use((req, res, next) => (req.method === 'GET' ? res.sendFile(`${dist}/index.html`) : next()));
  }
  app.use(errorHandler);
  return app;
}
