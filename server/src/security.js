import crypto from 'node:crypto';

const secret = () => crypto.createHash('sha256').update(process.env.APP_SECRET || 'dev-only-secret').digest();

export const sha = (text) => crypto.createHash('sha256').update(String(text)).digest('hex');
export const tenantOf = (apiKey) => sha(apiKey).slice(0, 16);
export const newToken = () => crypto.randomBytes(16).toString('base64url');

// TMS keys are needed again later (reminders, retries), so they are encrypted, not hashed.
export function encrypt(text) {
  const iv = crypto.randomBytes(12);
  const c = crypto.createCipheriv('aes-256-gcm', secret(), iv);
  const data = Buffer.concat([c.update(text, 'utf8'), c.final()]);
  return Buffer.concat([iv, c.getAuthTag(), data]).toString('base64');
}
export function decrypt(blob) {
  const b = Buffer.from(blob, 'base64');
  const d = crypto.createDecipheriv('aes-256-gcm', secret(), b.subarray(0, 12));
  d.setAuthTag(b.subarray(12, 28));
  return Buffer.concat([d.update(b.subarray(28)), d.final()]).toString('utf8');
}
