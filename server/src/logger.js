import { maskPII } from './agent/mask.js';

const write = (level, message, extra) => {
  const line = JSON.stringify({ at: new Date().toISOString(), level, message, ...extra });
  // Everything is masked on the way out, so a careless log call cannot leak PII.
  // The timestamp is kept as is (it is never personal data).
  process.stdout.write(`${line.slice(0, 33)}${maskPII(line.slice(33))}\n`);
};

export const log = {
  info: (message, extra) => write('info', message, extra),
  warn: (message, extra) => write('warn', message, extra),
  error: (message, extra) => write('error', message, extra),
};
