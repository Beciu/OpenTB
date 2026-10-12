import { useEffect, useState } from 'react';
import { fetchFeedback, postFeedback, type FeedbackItem } from '../api';
import { useLang, useT } from '../lib/i18n';

// Bug reports and feedback: anyone writes one at the end of Settings; the
// server keeps them for its owner (backend services/feedback), whose admin
// device reads them in Settings → Bug reports and feedback.

const MAX = 4000;

export function FeedbackForm() {
  const t = useT();
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<{ ok: boolean; text: string } | null>(null);
  const send = async () => {
    const body = text.trim();
    if (!body || busy) return;
    setBusy(true); setResult(null);
    const r = await postFeedback(body, window.location.pathname);
    setBusy(false);
    if (r.ok) setText('');
    setResult({
      ok: r.ok,
      text: r.ok
        ? t('Sent. Thank you!')
        : r.code === 'DAILY_LIMIT' ? t('That’s 20 messages today, the most for one day. Try again tomorrow.') : t('Couldn’t send. Try again.'),
    });
  };
  return (
    <section data-setting="Report a bug or send feedback">
      <h2 className="px-1 mb-2 text-[12px] font-semibold text-[color:var(--color-text-3)]">{t('Report a bug or send feedback')}</h2>
      <div className="card p-3 space-y-2">
        <textarea
          value={text}
          onChange={(e) => { setText(e.target.value.slice(0, MAX)); setResult(null); }}
          rows={7}
          maxLength={MAX}
          placeholder={t('What went wrong, or what would you like? Say what you tapped and what you expected.')}
          aria-label={t('Report a bug or send feedback')}
          className="
            w-full min-h-[10rem] resize-y bg-[color:var(--color-canvas-2)]
            border border-[color:var(--color-line)] focus:border-[color:var(--color-primary)]
            outline-none rounded-[12px] p-3
            text-[14px] leading-relaxed text-[color:var(--color-text-1)] placeholder:text-[color:var(--color-text-3)]
          "
        />
        <div className="flex items-center gap-3">
          <p role="status" className={`min-w-0 flex-1 text-[12px] ${result ? (result.ok ? 'text-[color:var(--color-ok)]' : 'text-[color:var(--color-danger)]') : 'text-[color:var(--color-text-3)]'}`}>
            {result ? result.text : t('Goes to whoever runs this server, with this device’s name.')}
          </p>
          <button type="button" onClick={send} disabled={busy || !text.trim()} className="btn-primary shrink-0 px-4 py-2 text-[13px]">
            {busy ? t('Sending…') : t('Send')}
          </button>
        </div>
      </div>
    </section>
  );
}

/** Admin only: everything riders sent, newest first. */
export function FeedbackList() {
  const t = useT();
  const lang = useLang();
  const [items, setItems] = useState<FeedbackItem[] | null>(null);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    const c = new AbortController();
    fetchFeedback(c.signal).then((r) => setItems(r.items)).catch(() => !c.signal.aborted && setFailed(true));
    return () => c.abort();
  }, []);
  const when = new Intl.DateTimeFormat(lang === 'ro' ? 'ro-RO' : 'en-GB', {
    day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit', timeZone: 'Europe/Bucharest',
  });
  if (!items) {
    return <p className="px-1 text-[13px] text-[color:var(--color-text-3)]">{failed ? t('Only for admin devices on the server’s own network.') : t('Loading…')}</p>;
  }
  if (items.length === 0) return <p className="px-1 text-[13px] text-[color:var(--color-text-3)]">{t('Nothing sent yet.')}</p>;
  return (
    <ul className="space-y-2">
      {items.map((f, i) => (
        <li key={`${f.at}-${i}`} className="card px-4 py-3 space-y-1.5">
          <p className="flex flex-wrap items-baseline gap-x-2 text-[12px] text-[color:var(--color-text-3)]">
            <span className="font-semibold text-[color:var(--color-text-1)]">{f.device_name ?? t('Unnamed device ({id})', { id: f.device_id.slice(-6) })}</span>
            <span>{when.format(new Date(f.at))}</span>
            {f.app && <span>{f.app}</span>}
            {f.page && <span className="break-all">{f.page}</span>}
          </p>
          <p className="text-[14px] leading-relaxed whitespace-pre-wrap break-words text-[color:var(--color-text-1)]">{f.text}</p>
        </li>
      ))}
    </ul>
  );
}
