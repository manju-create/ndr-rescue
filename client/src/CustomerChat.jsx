import { useState } from 'react';
import { api } from './api';
import { usePolling } from './hooks';
import Messages, { Composer } from './Messages';

export default function CustomerChat({ token }) {
  const { data, error, reload } = usePolling(() => api(`/chat/${token}`), 3000, [token]);
  const [sending, setSending] = useState(false);

  async function send(text) {
    setSending(true);
    try {
      await api(`/chat/${token}/messages`, { method: 'POST', body: { text } });
    } finally {
      setSending(false);
      reload();
    }
  }

  if (!data) return <p className="center">{error || 'Loading…'}</p>;
  return (
    <div className="phone">
      <header>
        <strong>{data.brand} delivery</strong>
        <small>{sending ? 'typing…' : 'by Dellivery'}</small>
      </header>
      <Messages messages={data.messages} mine={['customer']} />
      <Composer onSend={send} disabled={sending} placeholder="Type a message" />
    </div>
  );
}
