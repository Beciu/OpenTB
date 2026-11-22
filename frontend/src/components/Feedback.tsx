import { useEffect, useRef, useState } from 'react';
import { fetchFeedback, fetchFeedbackFile, postFeedback, type FeedbackFile, type FeedbackItem } from '../api';
import { KIND_LABEL, deviceKind } from '../lib/admin';
import { useLang, useT } from '../lib/i18n';

// Bug reports and feedback: anyone writes one at the end of Settings; the
// server keeps them for its owner (backend services/feedback), whose admin
// device reads them in Settings → Bug reports and feedback.

const MAX = 4000;
// Files sent with one message, all together (backend services/feedback).
const MAX_FILES = 10;
const MAX_FILES_BYTES = 10 * 1024 * 1024;

const mb = (bytes: number) => (bytes / (1024 * 1024)).toFixed(1);
// A file's size: KB below one MB.
const size = (bytes: number) => (bytes < 1024 * 1024 ? `${Math.max(1, Math.round(bytes / 1024))} KB` : `${mb(bytes)} MB`);

// heading: off on its own Settings page, whose title says the same.
export function FeedbackForm({ heading = true }: { heading?: boolean }) {
  const t = useT();
  const [text, setText] = useState('');
  const [files, setFiles] = useState<File[]>([]);
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<{ ok: boolean; text: string } | null>(null);
  const picker = useRef<HTMLInputElement>(null);
  const total = files.reduce((n, f) => n + f.size, 0);
  const tooMuch = total > MAX_FILES_BYTES || files.length > MAX_FILES;
  const addFiles = (list: FileList | null) => {
    // Copied now: the input's FileList empties when the picker resets.
    const picked = list ? [...list].filter((f) => f.size > 0) : [];
    if (!picked.length) return;
    setResult(null);
    setFiles((have) => {
      const seen = new Set(have.map((f) => `${f.name}|${f.size}|${f.lastModified}`));
      return [...have, ...picked.filter((f) => !seen.has(`${f.name}|${f.size}|${f.lastModified}`))];
    });
  };
  const send = async () => {
    const body = text.trim();
    if (!body || busy || tooMuch) return;
    setBusy(true); setResult(null);
    const r = await postFeedback(body, window.location.pathname, files);
    setBusy(false);
    if (r.ok) { setText(''); setFiles([]); }
    setResult({
      ok: r.ok,
      text: r.ok
        ? t('Sent. Thank you!')
        : r.code === 'DAILY_LIMIT' ? t('That’s 20 messages today, the most for one day. Try again tomorrow.')
          : r.code === 'FILES_TOO_LARGE' || r.code === 'PAYLOAD_TOO_LARGE' ? t('Files can be 10 MB in all.')
            : t('Couldn’t send. Try again.'),
    });
  };
  return (
    <section data-setting="Report a bug or send feedback">
      {heading && <h2 className="px-1 mb-2 text-[12px] font-semibold text-[color:var(--color-text-3)]">{t('Report a bug or send feedback')}</h2>}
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
        {files.length > 0 && (
          <ul className="space-y-1">
            {files.map((f, i) => (
              <li key={`${f.name}-${f.size}-${f.lastModified}`} className="flex items-center gap-2 rounded-[10px] bg-[color:var(--color-canvas-2)] pl-3 pr-1 py-1 text-[13px]">
                <PaperclipIcon />
                <span className="min-w-0 flex-1 truncate text-[color:var(--color-text-1)]">{f.name}</span>
                <span className="shrink-0 text-[12px] text-[color:var(--color-text-3)]">{size(f.size)}</span>
                <button
                  type="button"
                  onClick={() => { setFiles((have) => have.filter((_, j) => j !== i)); setResult(null); }}
                  aria-label={t('Remove {name}', { name: f.name })}
                  className="shrink-0 w-8 h-8 rounded-full flex items-center justify-center text-[color:var(--color-text-2)] hover:bg-[color:var(--color-surface-2)]"
                >
                  ×
                </button>
              </li>
            ))}
          </ul>
        )}
        <div className="flex items-center gap-2">
          <input
            ref={picker}
            type="file"
            multiple
            className="hidden"
            onChange={(e) => { addFiles(e.target.files); e.target.value = ''; }}
          />
          <button
            type="button"
            onClick={() => picker.current?.click()}
            disabled={busy || files.length >= MAX_FILES}
            className="inline-flex items-center gap-1.5 rounded-full border border-dashed border-[color:var(--color-line)] px-3 py-1.5 text-[13px] font-semibold text-[color:var(--color-text-1)] hover:border-[color:var(--color-primary)] disabled:opacity-50"
          >
            <PaperclipIcon />
            {t('Attach files')}
          </button>
          <span className={`text-[12px] ${tooMuch ? 'text-[color:var(--color-danger)] font-semibold' : 'text-[color:var(--color-text-3)]'}`}>
            {files.length > 0
              ? t('{used} of 10 MB', { used: mb(total) })
              : t('Up to 10 MB')}
          </span>
        </div>
        <div className="flex items-center gap-3">
          <p role="status" className={`min-w-0 flex-1 text-[12px] ${result ? (result.ok ? 'text-[color:var(--color-ok)]' : 'text-[color:var(--color-danger)]') : 'text-[color:var(--color-text-3)]'}`}>
            {result ? result.text
              : tooMuch ? t('Files can be 10 MB in all.')
                : t('Goes to whoever runs this server, with this device’s name.')}
          </p>
          <button type="button" onClick={send} disabled={busy || !text.trim() || tooMuch} className="btn-primary shrink-0 px-4 py-2 text-[13px]">
            {busy ? t('Sending…') : t('Send')}
          </button>
        </div>
      </div>
    </section>
  );
}

// A file sent with feedback, in the admin list: pictures and videos open
// in a new tab, anything else downloads.
function SentFile({ feedbackId, file }: { feedbackId: string; file: FeedbackFile }) {
  const t = useT();
  const [state, setState] = useState<'idle' | 'busy' | 'failed'>('idle');
  const open = async () => {
    setState('busy');
    // The tab opens now, while the tap still counts, and gets the file
    // once it is here; popup blockers stop a late window.open.
    const shown = /^(image|video)\//.test(file.type);
    const tab = shown ? window.open('', '_blank') : null;
    try {
      const url = URL.createObjectURL(await fetchFeedbackFile(feedbackId, file.id));
      if (tab) tab.location.href = url;
      else {
        const a = document.createElement('a');
        a.href = url; a.download = file.name;
        document.body.append(a); a.click(); a.remove();
      }
      setTimeout(() => URL.revokeObjectURL(url), 60_000);
      setState('idle');
    } catch {
      tab?.close();
      setState('failed');
    }
  };
  return (
    <button
      type="button"
      onClick={open}
      disabled={state === 'busy'}
      className="inline-flex max-w-full items-center gap-1.5 rounded-full border border-[color:var(--color-line)] px-2.5 py-1 text-[12px] text-[color:var(--color-text-1)] hover:border-[color:var(--color-primary)] disabled:opacity-60"
    >
      <PaperclipIcon />
      <span className="truncate">{file.name}</span>
      <span className="shrink-0 text-[color:var(--color-text-3)]">{state === 'failed' ? t('Couldn’t open') : size(file.size)}</span>
    </button>
  );
}

function PaperclipIcon() {
  return (
    <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden className="shrink-0 text-[color:var(--color-text-3)]">
      <path d="M21 11.5 12.5 20a5.5 5.5 0 0 1-7.8-7.8l8.5-8.5a3.7 3.7 0 0 1 5.2 5.2l-8.5 8.5a1.8 1.8 0 0 1-2.6-2.6L15 7" />
    </svg>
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
    return <p className="px-1 text-[13px] text-[color:var(--color-text-3)]">{failed ? t('Only for devices on the server’s own network.') : t('Loading…')}</p>;
  }
  if (items.length === 0) return <p className="px-1 text-[13px] text-[color:var(--color-text-3)]">{t('Nothing sent yet.')}</p>;
  return (
    <ul className="space-y-2">
      {items.map((f, i) => (
        <li key={`${f.at}-${i}`} className="card px-4 py-3 space-y-1.5">
          <p className="flex flex-wrap items-baseline gap-x-2 text-[12px] text-[color:var(--color-text-3)]">
            <span className="font-semibold text-[color:var(--color-text-1)]">{f.device_name ?? t('Unnamed device ({id})', { id: f.device_id.slice(-6) })}{deviceKind(f.device_id) && ` · ${KIND_LABEL[deviceKind(f.device_id)!]}`}</span>
            <span>{when.format(new Date(f.at))}</span>
            {f.app && <span>{f.app}</span>}
            {f.page && <span className="break-all">{f.page}</span>}
            {f.count != null && f.count > 1 && f.first_at && (
              <span className="font-semibold text-[color:var(--color-text-1)]">{t('{n} requests since {time}', { n: f.count, time: when.format(new Date(f.first_at)) })}</span>
            )}
          </p>
          <p className="text-[14px] leading-relaxed whitespace-pre-wrap break-words text-[color:var(--color-text-1)]">{f.page === 'ac-sharing-request' ? t(f.text) : f.text}</p>
          {f.id && f.files && f.files.length > 0 && (
            <ul className="flex flex-wrap gap-1.5 pt-0.5">
              {f.files.map((file) => <li key={file.id}><SentFile feedbackId={f.id!} file={file} /></li>)}
            </ul>
          )}
        </li>
      ))}
    </ul>
  );
}
