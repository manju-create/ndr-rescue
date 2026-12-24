import { useEffect, useRef } from 'react';

const time = (at) => new Date(at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
const link = (text) =>
  text.split(/(https:\/\/\S+)/).map((part, i) =>
    part.startsWith('https://') ? <a key={i} href={part} target="_blank" rel="noreferrer">{part}</a> : part);

// `mine` is who is looking: their bubbles sit on the right.
export default function Messages({ messages, mine }) {
  const end = useRef(null);
  // Braces matter: newer Chrome returns a Promise here, and React would call it as a cleanup function.
  useEffect(() => {
    end.current?.scrollIntoView({ block: 'nearest' });
  }, [messages.length]);
  return (
    <div className="messages">
      {messages.map((m) => (
        <div key={m.id} className={`bubble ${mine.includes(m.from) ? 'right' : 'left'} ${m.from}`}>
          {m.from === 'ops' && <b>Dellivery team</b>}
          <span>{link(m.text)}</span>
          <small>{time(m.at)}</small>
        </div>
      ))}
      <div ref={end} />
    </div>
  );
}

export function Composer({ onSend, disabled, placeholder }) {
  async function submit(event) {
    event.preventDefault();
    const form = event.target;
    const text = form.text.value.trim();
    if (!text) return;
    form.text.value = '';
    try {
      await onSend(text);
    } catch (err) {
      form.text.value = text;
      alert(err.message);
    }
  }
  return (
    <form className="composer" onSubmit={submit}>
      <input name="text" placeholder={placeholder} disabled={disabled} autoComplete="off" maxLength={1000} />
      <button disabled={disabled}>Send</button>
    </form>
  );
}
