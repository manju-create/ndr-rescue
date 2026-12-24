import { limiterForKey } from './rateLimiter.js';

export class TmsError extends Error {
  constructor(message, { status, code, ambiguous = false } = {}) {
    super(message);
    this.name = 'TmsError';
    this.status = status;
    this.code = code;
    // true = we do not know whether the TMS applied the request.
    this.ambiguous = ambiguous;
  }
}

const sleepMs = (ms) => new Promise((r) => setTimeout(r, ms));

export function createTmsClient({
  apiKey,
  baseUrl = process.env.TMS_BASE_URL || 'https://d2fx6o52qv8n2b.cloudfront.net',
  limiter = limiterForKey(apiKey),
  maxAttempts = 6,
  timeoutMs = 15_000,
  backoffBaseMs = 500,
  sleep = sleepMs,
} = {}) {
  if (!apiKey) throw new Error('TMS api key is required');

  async function request(method, path, { body, idempotencyKey, priority = 'high' } = {}) {
    const headers = { authorization: `Bearer ${apiKey}` };
    if (body) headers['content-type'] = 'application/json';
    if (idempotencyKey) headers['idempotency-key'] = idempotencyKey;
    // Retrying a write is only safe when the TMS can de-duplicate it.
    if (method !== 'GET' && !idempotencyKey && path !== '/v1/webhooks') {
      throw new Error(`Write without Idempotency-Key: ${path}`);
    }

    let lastError;
    let throttled = 0;
    for (let attempt = 1; attempt <= maxAttempts; ) {
      await limiter.acquire(priority);
      let res;
      let data;
      try {
        res = await fetch(baseUrl + path, {
          method,
          headers,
          body: body ? JSON.stringify(body) : undefined,
          signal: AbortSignal.timeout(timeoutMs),
        });
        data = await res.json();
      } catch (err) {
        // Timeout, reset connection or cut-off body: the request may have been applied.
        lastError = new TmsError(`network error: ${err.cause?.code || err.name}`, { ambiguous: true });
        if (res && res.status >= 400 && res.status < 500) {
          if (res.status !== 429) throw new TmsError(`TMS ${res.status}`, { status: res.status });
        } else {
          await sleep(backoff(attempt++));
          continue;
        }
      }

      if (res.ok) return data;

      if (res.status === 429 && ++throttled <= 5) {
        const seconds = Number(res.headers.get('retry-after')) || 5;
        limiter.pause(seconds * 1000);
        await sleep(seconds * 1000);
        continue; // being throttled is not a failed attempt
      }

      const error = new TmsError(data?.error?.message || `TMS ${res.status}`, {
        status: res.status,
        code: data?.error?.code,
        ambiguous: res.status >= 500,
      });
      if (res.status < 500) throw error; // our request is wrong; retrying cannot help
      lastError = error;
      await sleep(backoff(attempt++));
    }
    throw lastError;
  }

  // Exponential backoff with jitter, capped so a chat reply is not stuck too long.
  function backoff(attempt) {
    const delay = Math.min(backoffBaseMs * 2 ** (attempt - 1), 8000);
    return delay / 2 + Math.random() * (delay / 2);
  }

  const shipment = (awb) => `/v1/shipments/${encodeURIComponent(awb)}`;

  // Walks every page. Yields page by page so the caller can save as it goes.
  async function* ndrPages({ status, perPage = 50, priority = 'low' } = {}) {
    let page = 1;
    while (page) {
      const q = new URLSearchParams({ page: String(page), per_page: String(perPage) });
      if (status) q.set('status', status);
      const res = await request('GET', `/v1/ndr?${q}`, { priority });
      yield res.data;
      page = res.next_page;
    }
  }

  return {
    request,
    ndrPages,
    async getNdr(awb) {
      const res = await request('GET', `/v1/ndr?${new URLSearchParams({ awb })}`);
      return res.data.at(-1) ?? null;
    },
    getShipment: (awb) => request('GET', shipment(awb)),
    checkPincode: (pin) => request('GET', `/v1/pincodes/${encodeURIComponent(pin)}`),
    reattempt: (awb, body, idempotencyKey) =>
      request('POST', `${shipment(awb)}/reattempt`, { body, idempotencyKey }),
    updateAddress: (awb, body, idempotencyKey) =>
      request('POST', `${shipment(awb)}/address`, { body, idempotencyKey }),
    switchToPrepaid: (awb, idempotencyKey) =>
      request('POST', `${shipment(awb)}/payment-mode`, { body: { mode: 'prepaid' }, idempotencyKey }),
    confirmRto: (awb, body, idempotencyKey) =>
      request('POST', `${shipment(awb)}/rto`, { body, idempotencyKey }),
    optOut: (awb, idempotencyKey) =>
      request('POST', `${shipment(awb)}/opt-out`, { body: {}, idempotencyKey }),
    registerWebhook: (url) => request('POST', '/v1/webhooks', { body: { url } }),
  };
}
