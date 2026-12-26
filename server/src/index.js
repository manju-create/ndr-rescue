import mongoose from 'mongoose';
import { createApp } from './app.js';
import { startJobs } from './services/jobs.js';
import { webhookSecret } from './routes/webhook.js';
import { createTmsClient } from './tms/client.js';
import { log } from './logger.js';

if (process.env.NODE_ENV === 'production' && !process.env.APP_SECRET) throw new Error('APP_SECRET must be set in production');

await mongoose.connect(process.env.MONGODB_URI || 'mongodb://127.0.0.1:27017', { dbName: process.env.MONGODB_DB || 'ndr_rescue' });
await Promise.all(Object.values(mongoose.models).map((m) => m.init()));

const port = process.env.PORT || 4000;
createApp().listen(port, () => log.info('listening', { port: String(port) }));
startJobs();

// Render sets RENDER_EXTERNAL_URL; polling covers us if the webhook never fires.
const publicUrl = process.env.PUBLIC_URL || process.env.RENDER_EXTERNAL_URL;
if (publicUrl && process.env.TMS_API_KEY) {
  createTmsClient({ apiKey: process.env.TMS_API_KEY })
    .registerWebhook(`${publicUrl}/api/webhooks/tms/${webhookSecret()}`)
    .then(() => log.info('webhook registered'))
    .catch((err) => log.warn('webhook registration failed', { error: err.message }));
}

// Render's free plan sleeps after 15 minutes without inbound traffic, which would also
// pause polling and reminders. Calling our own public address counts as traffic.
if (process.env.RENDER_EXTERNAL_URL) {
  setInterval(() => {
    fetch(`${process.env.RENDER_EXTERNAL_URL}/api/health`, { signal: AbortSignal.timeout(30_000) })
      .catch((err) => log.warn('keep-awake call failed', { error: err.message }));
  }, 10 * 60_000);
}
