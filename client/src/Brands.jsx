import { usePolling } from './hooks';

const ACTIONS = ['reattempt', 'address', 'prepaid', 'rto'];
const LANGUAGES = ['en', 'hinglish', 'hi', 'ta'];

export default function Brands({ call }) {
  const { data, error, reload } = usePolling(() => call('/brands'), 60000, []);

  async function save(event, name) {
    event.preventDefault();
    const form = new FormData(event.target);
    try {
      await call(`/brands/${encodeURIComponent(name)}`, {
        method: 'PUT',
        body: { tone: form.get('tone'), allowedActions: form.getAll('action'), languages: form.getAll('language') },
      });
      reload();
    } catch (err) {
      alert(err.message);
    }
  }

  const boxes = (name, options, chosen) =>
    options.map((o) => (
      <label key={o}><input type="checkbox" name={name} value={o} defaultChecked={chosen.includes(o)} /> {o}</label>
    ));

  return (
    <div className="page">
      {error && <p className="error">{error}</p>}
      <p className="muted">An action that is not allowed is passed to the ops team instead of being done by the bot.</p>
      {data?.map((b) => (
        <form key={b.name + b.tone + b.allowedActions + b.languages} className="brand" onSubmit={(e) => save(e, b.name)}>
          <b>{b.name}</b>
          <label>Tone <select name="tone" defaultValue={b.tone}><option>friendly</option><option>formal</option></select></label>
          <span>Actions: {boxes('action', ACTIONS, b.allowedActions)}</span>
          <span>Languages: {boxes('language', LANGUAGES, b.languages)}</span>
          <button>Save</button>
        </form>
      ))}
    </div>
  );
}
