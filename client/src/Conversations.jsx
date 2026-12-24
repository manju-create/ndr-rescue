import { useState } from 'react';
import { usePolling } from './hooks';
import Messages, { Composer } from './Messages';

const STATUSES = ['open', 'resolved', 'handoff', 'closed', 'opted_out'];
const REASONS = ['CUSTOMER_NOT_REACHABLE', 'ADDRESS_ISSUE', 'FUTURE_DELIVERY_REQUESTED', 'CUSTOMER_REFUSED', 'COD_NOT_READY'];
const LANGUAGES = ['en', 'hinglish', 'hi', 'ta'];
const nice = (s) => (s ? s.replaceAll('_', ' ').toLowerCase() : '—');

function Select({ label, value, options, onChange, format = nice }) {
  return (
    <select value={value} onChange={(e) => onChange(e.target.value)} aria-label={label}>
      <option value="">{label}: all</option>
      {options.map((o) => <option key={o} value={o}>{format(o)}</option>)}
    </select>
  );
}

export default function Conversations({ call, selected, onSelect }) {
  const [filters, setFilters] = useState({ status: '', brand: '', reasonCode: '', language: '', awb: '' });
  const query = new URLSearchParams(Object.entries(filters).filter(([, v]) => v)).toString();
  const { data: list, error } = usePolling(() => call(`/conversations?${query}`), 5000, [query]);
  const { data: brands } = usePolling(() => call('/brands'), 60000, []);
  const set = (key) => (value) => setFilters((f) => ({ ...f, [key]: value }));

  return (
    <div className="split">
      <section className="list">
        <div className="filters">
          <Select label="Status" value={filters.status} options={STATUSES} onChange={set('status')} />
          <Select label="Brand" value={filters.brand} options={brands?.map((b) => b.name) ?? []} onChange={set('brand')} format={(name) => name} />
          <Select label="Reason" value={filters.reasonCode} options={REASONS} onChange={set('reasonCode')} />
          <Select label="Language" value={filters.language} options={LANGUAGES} onChange={set('language')} />
          <input placeholder="Search AWB" value={filters.awb} onChange={(e) => set('awb')(e.target.value)} />
        </div>
        {error && <p className="error">{error}</p>}
        {list?.length === 0 && <p className="muted">No conversations match.</p>}
        {list?.map((c) => (
          <button key={c.id} className={`row ${selected === c.id ? 'active' : ''}`} onClick={() => onSelect(c.id)}>
            <span><b>{c.awb}</b> · {c.brand}</span>
            <span className={`tag ${c.status}`}>{c.takenOver ? 'with ops' : nice(c.status)}</span>
            <small>{nice(c.reasonCode)} · {c.language}{c.outcome ? ` · ${c.outcome}` : ''}{c.closeReason ? ` · ${c.closeReason}` : ''}</small>
          </button>
        ))}
      </section>
      {selected ? <Detail key={selected} id={selected} call={call} /> : <p className="muted center">Select a conversation.</p>}
    </div>
  );
}

function Detail({ id, call }) {
  const { data, error, reload } = usePolling(() => call(`/conversations/${id}`), 3000, [id]);
  const [tms, setTms] = useState(null);
  if (!data) return <p className="center">{error || 'Loading…'}</p>;
  const { conversation: c, ndr, messages, timeline, writes } = data;

  const post = async (path, body) => {
    await call(`/conversations/${id}/${path}`, { method: 'POST', body });
    reload();
  };
  const checkTms = async () => {
    setTms('Asking the TMS…');
    try {
      const s = await call(`/conversations/${id}/tms`);
      setTms(`${s.status} · ${s.paymentMode}${s.nextAttempt ? ` · ${s.nextAttempt.date} ${s.nextAttempt.slot}` : ''}${s.optedOut ? ' · opted out' : ''}`);
    } catch (err) {
      setTms(err.message);
    }
  };

  return (
    <>
      <section className="chat">
        <header>
          <div><b>{c.awb}</b> <span className={`tag ${c.status}`}>{nice(c.status)}</span></div>
          <button onClick={() => post('takeover', { release: c.takenOver })} disabled={c.status === 'opted_out'}>
            {c.takenOver ? 'Return to bot' : 'Take over'}
          </button>
        </header>
        <Messages messages={messages} mine={['bot', 'ops']} />
        <Composer
          onSend={(text) => post('messages', { text })}
          disabled={!c.takenOver}
          placeholder={c.takenOver ? 'Reply as the Dellivery team' : 'Take over to reply'}
        />
      </section>
      <aside>
        <h3>Shipment</h3>
        {ndr && (
          <dl>
            <dt>Customer</dt><dd>{ndr.customer.name} · {ndr.customer.phone}</dd>
            <dt>Reason</dt><dd>{ndr.courierRemark} (attempt {ndr.attemptNo})</dd>
            <dt>Order</dt><dd>{ndr.items?.[0]?.name} · ₹{ndr.codAmount} {ndr.paymentMode}</dd>
            <dt>Address on record</dt><dd>{ndr.address?.line1}, {ndr.address?.city} {ndr.address?.pincode}</dd>
          </dl>
        )}
        <p><a href={data.chatPath} target="_blank" rel="noreferrer">Open customer chat ↗</a></p>
        <button onClick={checkTms}>Check TMS status</button>
        {tms && <p>{tms}</p>}
        {writes.length > 0 && <h3>TMS writes</h3>}
        {writes.map((w) => (
          <p key={w.id} title={`Idempotency-Key: ${w.key}`}>
            {w.action}: <span className={`tag ${w.status}`}>{w.status}</span> <small>{w.attempts} send(s) {w.error}</small>
          </p>
        ))}
        <h3>Timeline</h3>
        <ul className="timeline">
          {timeline.map((e) => (
            <li key={e.id}>
              <small>{new Date(e.at).toLocaleString()} · {e.actor}</small>
              <div>{nice(e.type)}{e.detail ? `: ${e.detail}` : ''}</div>
            </li>
          ))}
        </ul>
      </aside>
    </>
  );
}
