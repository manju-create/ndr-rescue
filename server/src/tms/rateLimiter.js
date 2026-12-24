// Sliding-window limiter: at most `limit` calls in any `windowMs`.
// Two queues: chat/write calls ("high") go before background polling ("low"),
// so a 40-page poll never makes a customer wait behind it.
export function createRateLimiter({ limit = 28, windowMs = 60_000, now = Date.now } = {}) {
  const sent = [];
  const queues = { high: [], low: [] };
  let timer = null;
  let pausedUntil = 0;

  function drain() {
    clearTimeout(timer);
    timer = null;
    while (queues.high.length || queues.low.length) {
      const t = now();
      while (sent.length && t - sent[0] >= windowMs) sent.shift();
      let wait = pausedUntil - t;
      if (sent.length >= limit) wait = Math.max(wait, windowMs - (t - sent[0]));
      if (wait > 0) {
        timer = setTimeout(drain, wait);
        return;
      }
      sent.push(t);
      (queues.high.shift() ?? queues.low.shift())();
    }
  }

  return {
    acquire(priority = 'high') {
      return new Promise((resolve) => {
        queues[priority].push(resolve);
        if (!timer) drain();
      });
    },
    // Called on a 429: nobody using this key may send until Retry-After has passed.
    pause(ms) {
      pausedUntil = Math.max(pausedUntil, now() + ms);
    },
  };
}

// The TMS limit is per API key, so every key gets its own limiter (the eval hooks
// send a different key per request).
const limiters = new Map();
export function limiterForKey(apiKey, options) {
  if (!limiters.has(apiKey)) limiters.set(apiKey, createRateLimiter(options));
  return limiters.get(apiKey);
}
