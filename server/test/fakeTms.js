// A small in-memory TMS that misbehaves on demand, the same way the sandbox does.
import express from 'express';

export async function startFakeTms({ ndrs = [] } = {}) {
  const state = {
    ndrs,
    shipments: new Map(),
    calls: [],
    // Queue of faults, consumed by matching requests:
    //   { match: /reattempt/, mode: '500' | '429' | 'lose-response' | 'timeout' }
    faults: [],
    idempotency: new Map(),
  };
  const ship = (awb) => {
    if (!state.shipments.has(awb)) {
      const n = state.ndrs.find((x) => x.awb === awb);
      state.shipments.set(awb, {
        awb,
        status: 'NDR',
        payment_mode: n?.payment_mode ?? 'COD',
        address: { ...n?.address },
        next_attempt: null,
        opted_out: false,
        timeline: [],
      });
    }
    return state.shipments.get(awb);
  };

  const app = express();
  app.use(express.json());
  app.use((req, res, next) => {
    state.calls.push({ method: req.method, path: req.path, key: req.get('idempotency-key') });
    const i = state.faults.findIndex((f) => f.match.test(`${req.method} ${req.originalUrl}`));
    if (i === -1) return next();
    const [fault] = state.faults.splice(i, 1);
    if (fault.mode === '500') return res.status(500).json({ error: { code: 'BOOM' } });
    if (fault.mode === '429') return res.status(429).set('retry-after', '1').json({ error: {} });
    if (fault.mode === 'lose-response') {
      // Apply the write, then drop the connection before answering.
      res.json = () => req.socket.destroy();
      return next();
    }
    if (fault.mode === 'timeout') return; // never answers, nothing applied
    next();
  });

  app.get('/v1/ndr', (req, res) => {
    const list = req.query.awb ? state.ndrs.filter((n) => n.awb === req.query.awb) : state.ndrs;
    const per = Number(req.query.per_page) || 50;
    const page = Number(req.query.page) || 1;
    res.json({
      data: list.slice((page - 1) * per, page * per),
      next_page: page * per < list.length ? page + 1 : null,
    });
  });
  app.get('/v1/shipments/:awb', (req, res) => res.json(ship(req.params.awb)));
  app.get('/v1/pincodes/:pin', (req, res) => {
    const valid = /^\d{6}$/.test(req.params.pin);
    res.json({ pincode: req.params.pin, valid, serviceable: valid && !req.params.pin.startsWith('9') });
  });

  const write = (path, event, apply) =>
    app.post(`/v1/shipments/:awb/${path}`, (req, res) => {
      const key = req.get('idempotency-key');
      if (key && state.idempotency.has(key)) return res.json(state.idempotency.get(key));
      const s = ship(req.params.awb);
      const detail = apply(s, req.body) ?? '';
      s.timeline.push({ at: new Date().toISOString(), event, detail });
      const copy = structuredClone(s);
      if (key) state.idempotency.set(key, copy);
      res.json(copy);
    });
  write('reattempt', 'REATTEMPT_SCHEDULED', (s, b) => {
    s.status = 'REATTEMPT_SCHEDULED';
    s.next_attempt = { date: b.date, slot: b.slot };
    return `${b.date} ${b.slot}: ${b.note ?? ''}`;
  });
  write('address', 'ADDRESS_UPDATED', (s, b) => {
    s.address = b;
    return `${b.line1}, ${b.pincode}`;
  });
  write('payment-mode', 'PAYMENT_LINK_SENT', (s) => {
    s.payment_mode = 'PREPAID_PENDING';
    s.payment_link = `https://pay.example/${s.awb}`;
    return s.payment_link;
  });
  write('rto', 'RTO_CONFIRMED', (s, b) => {
    s.status = 'RTO_CONFIRMED';
    return b.reason;
  });
  write('opt-out', 'CUSTOMER_OPTED_OUT', (s) => {
    s.opted_out = true;
  });

  const server = app.listen(0);
  await new Promise((r) => server.once('listening', r));
  return {
    state,
    url: `http://127.0.0.1:${server.address().port}`,
    close: () => {
      server.closeAllConnections();
      return new Promise((r) => server.close(r));
    },
  };
}
