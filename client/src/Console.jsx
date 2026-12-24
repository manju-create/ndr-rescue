import { useCallback, useState } from 'react';
import { api } from './api';
import Conversations from './Conversations';
import Metrics from './Metrics';
import Outreach from './Outreach';
import Brands from './Brands';

const TABS = ['Conversations', 'Metrics', 'Outreach', 'Brands'];

export default function Console() {
  const [password, setPassword] = useState(sessionStorage.getItem('ops') || '');
  const [tab, setTab] = useState(TABS[0]);
  const [selected, setSelected] = useState(null);
  const [error, setError] = useState('');

  const call = useCallback(
    (path, options) =>
      api(`/ops${path}`, { ...options, password }).catch((err) => {
        if (err.status === 401) {
          sessionStorage.removeItem('ops');
          setPassword('');
        }
        throw err;
      }),
    [password],
  );

  async function login(event) {
    event.preventDefault();
    const value = event.target.password.value;
    try {
      await api('/ops/metrics', { password: value });
      sessionStorage.setItem('ops', value);
      setPassword(value);
      setError('');
    } catch (err) {
      setError(err.message);
    }
  }

  if (!password) {
    return (
      <form className="login" onSubmit={login}>
        <h2>NDR Rescue · Ops console</h2>
        <input type="password" name="password" placeholder="Desk password" autoFocus />
        <button>Sign in</button>
        {error && <p className="error">{error}</p>}
      </form>
    );
  }

  const open = (id) => {
    setSelected(id);
    setTab('Conversations');
  };
  return (
    <div className="console">
      <nav>
        <b>Dellivery NDR Rescue</b>
        {TABS.map((t) => <button key={t} className={t === tab ? 'active' : ''} onClick={() => setTab(t)}>{t}</button>)}
      </nav>
      {tab === 'Conversations' && <Conversations call={call} selected={selected} onSelect={setSelected} />}
      {tab === 'Metrics' && <Metrics call={call} />}
      {tab === 'Outreach' && <Outreach call={call} onStarted={open} />}
      {tab === 'Brands' && <Brands call={call} />}
    </div>
  );
}
