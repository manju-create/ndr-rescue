import { usePolling } from './hooks';

export default function Metrics({ call }) {
  const { data: m, error } = usePolling(() => call('/metrics'), 10000, []);
  if (!m) return <p className="center">{error || 'Loading…'}</p>;
  const tiles = [
    ['Open NDRs', m.openNdrs],
    ['Contacted', m.contacted],
    ['Replied', m.replied],
    ['Resolved', m.resolved],
    ['Rescued', m.rescued, 'new slot, new address or prepaid'],
    ['Rescued %', `${m.rescuedPct}%`, 'of contacted'],
    ['Median time to resolve', m.medianMinutesToResolve === null ? '—' : `${m.medianMinutesToResolve} min`, 'target: under 120'],
    ['RTO confirmed', m.rto],
    ['With ops', m.handoff],
    ['Opted out', m.optedOut],
    ['Cost per rescued', m.costPerRescuedInr === null ? '—' : `₹${m.costPerRescuedInr}`, 'target: ₹10 or less'],
  ];
  return (
    <div className="page">
      <div className="tiles">
        {tiles.map(([label, value, hint]) => (
          <div className="tile" key={label}>
            <small>{label}</small>
            <strong>{value}</strong>
            {hint && <small>{hint}</small>}
          </div>
        ))}
      </div>
      <p className="muted">
        Cost = LLM ₹{m.llmCostInr} + channel ₹{m.channelCostInr} (assumed price per business-initiated WhatsApp template; {m.botMessages} bot messages sent).
        Rescued means the customer agreed a fix that was written to the TMS, not that the parcel has been delivered.
      </p>
    </div>
  );
}
