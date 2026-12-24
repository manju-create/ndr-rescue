import { useState } from 'react';
import { usePolling } from './hooks';

const REASONS = ['CUSTOMER_NOT_REACHABLE', 'ADDRESS_ISSUE', 'FUTURE_DELIVERY_REQUESTED', 'CUSTOMER_REFUSED', 'COD_NOT_READY'];

// NDRs not messaged yet, plus a button that creates a fresh one in the sandbox for demos.
export default function Outreach({ call, onStarted }) {
  const { data, error } = usePolling(() => call('/ndrs'), 10000, []);
  const [busy, setBusy] = useState('');

  const run = async (label, fn) => {
    setBusy(label);
    try {
      await fn();
    } catch (err) {
      alert(err.message);
    }
    setBusy('');
  };
  const demo = (event) => {
    event.preventDefault();
    const f = event.target;
    run('Creating…', async () => {
      const { id } = await call('/sandbox-ndr', {
        method: 'POST',
        body: { reasonCode: f.reason.value, language: f.language.value, name: f.customer.value || 'Demo Customer' },
      });
      onStarted(id);
    });
  };

  return (
    <div className="page">
      <form className="filters" onSubmit={demo}>
        <b>New sandbox NDR:</b>
        <select name="reason">{REASONS.map((r) => <option key={r}>{r}</option>)}</select>
        <select name="language"><option value="en">en</option><option value="hi">hi</option><option value="ta">ta</option></select>
        <input name="customer" placeholder="Customer name" />
        <button disabled={!!busy}>{busy || 'Create and start chat'}</button>
      </form>
      <p>
        <button onClick={() => run('Syncing…', () => call('/sync', { method: 'POST' }))} disabled={!!busy}>Sync NDRs from TMS</button>
        <small className="muted"> A full sync takes over a minute because of the TMS rate limit.</small>
      </p>
      {error && <p className="error">{error}</p>}
      <table>
        <thead><tr><th>AWB</th><th>Brand</th><th>Reason</th><th>Failed at</th><th>COD</th><th /></tr></thead>
        <tbody>
          {data?.map((n) => (
            <tr key={n.awb}>
              <td>{n.awb}</td><td>{n.brand}</td><td>{n.reasonCode}</td>
              <td>{new Date(n.attemptedAt).toLocaleString()}</td><td>₹{n.codAmount}</td>
              <td>
                <button disabled={!!busy} onClick={() => run('Starting…', async () => onStarted((await call(`/ndrs/${n.awb}/start`, { method: 'POST' })).id))}>
                  Start chat
                </button>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
