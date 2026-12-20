import { useCallback, useEffect, useRef, useState } from 'react';
import {
  askRename, confirmDeviceCleanup, deleteSentMessage, fetchAdminDeviceList, fetchMessageMedia, fetchMyMessages, fetchSentMessages,
  keepDevice, markMessageSeen, sendDeviceMessage, type AdminDevice, type DeviceCleanup, type InboxMessage, type SentMessage,
} from '../api';
import { KIND_LABEL } from '../lib/admin';
import { useBackCloses } from '../lib/backCloses';
import { useLang, useT } from '../lib/i18n';
import { useSettings } from '../store';

// Messages from an admin to one device, picked by its name (backend
// services/deviceMessages): a text and/or a picture, a GIF too.
//
// DeviceMessageShow, on every page: what waits for this device shows full
// screen when OpenTB opens or comes back to the front, one at a time, until
// closed. DeviceMessageAdmin, in Settings → Message a device: write one,
// and see what was sent and whether it was seen.

const MAX_TEXT = 1000;
const MAX_MEDIA_BYTES = 10 * 1024 * 1024;
const MEDIA_ACCEPT = 'image/gif,image/png,image/jpeg,image/webp';

// A message's picture as a page address, while it is shown.
function useMediaUrl(id: string | null, admin = false): { url: string | null; failed: boolean } {
  const [state, setState] = useState<{ url: string | null; failed: boolean }>({ url: null, failed: false });
  useEffect(() => {
    if (!id) { setState({ url: null, failed: false }); return; }
    let url: string | null = null;
    let gone = false;
    setState({ url: null, failed: false });
    fetchMessageMedia(id, admin)
      .then((b) => { if (gone) return; url = URL.createObjectURL(b); setState({ url, failed: false }); })
      .catch(() => { if (!gone) setState({ url: null, failed: true }); });
    return () => { gone = true; if (url) URL.revokeObjectURL(url); };
  }, [id, admin]);
  return state;
}

export function DeviceMessageShow() {
  const t = useT();
  const named = useSettings((s) => s.deviceNameConfirmed);
  const [queue, setQueue] = useState<InboxMessage[]>([]);
  const busy = useRef(false);
  const check = useCallback(() => {
    if (busy.current) return;
    busy.current = true;
    fetchMyMessages()
      .then((m) => setQueue((have) => (have.length ? have : m)))
      .catch(() => undefined)
      .finally(() => { busy.current = false; });
  }, []);
  useEffect(() => {
    if (!named) return;
    check();
    const onShow = () => { if (document.visibilityState === 'visible') check(); };
    document.addEventListener('visibilitychange', onShow);
    return () => document.removeEventListener('visibilitychange', onShow);
  }, [named, check]);

  const m = queue[0] ?? null;
  const close = useCallback(() => {
    if (!m) return;
    markMessageSeen(m.id).catch(() => undefined);
    setQueue((q) => q.slice(1));
  }, [m]);
  useBackCloses(!!m, close, true);
  const media = useMediaUrl(m?.media ? m.id : null);
  if (!m || !named) return null;

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="opentb-device-message-title"
      className="fixed inset-0 z-[3950] flex items-center justify-center p-4 bg-black/80"
    >
      <div className="opentb-sheet-in w-full max-w-md card overflow-hidden shadow-[var(--shadow-pop)] flex flex-col max-h-[92dvh]">
        <p id="opentb-device-message-title" className="px-4 pt-3.5 pb-2 text-[12px] font-bold uppercase tracking-[0.12em] text-[color:var(--color-text-3)]">
          {m.by ? t('A message from {name}', { name: m.by }) : t('A message for you')}
        </p>
        {m.media && (
          <div className="min-h-[160px] flex items-center justify-center bg-black">
            {media.url
              ? <img src={media.url} alt="" className="w-full max-h-[62dvh] object-contain" />
              : <p className="p-6 text-[13px] text-white/70">{media.failed ? t('Couldn’t load the picture') : t('Loading…')}</p>}
          </div>
        )}
        {m.text && (
          <p className="opentb-scroll overflow-y-auto px-4 pt-3 text-[16px] leading-relaxed whitespace-pre-wrap break-words text-[color:var(--color-text-1)]">
            {m.text}
          </p>
        )}
        <div className="p-4 flex items-center gap-3">
          {queue.length > 1 && (
            <span className="text-[12px] text-[color:var(--color-text-3)]">{t('{n} more', { n: queue.length - 1 })}</span>
          )}
          <button type="button" onClick={close} autoFocus className="btn-primary ml-auto px-5 py-2.5 text-[14px]">
            {queue.length > 1 ? t('Next') : t('Close')}
          </button>
        </div>
      </div>
    </div>
  );
}

/** Admin only: send one device a message, and the ones sent. */
export function DeviceMessageAdmin() {
  const t = useT();
  const lang = useLang();
  const [devices, setDevices] = useState<AdminDevice[] | null>(null);
  const [cleanup, setCleanup] = useState<DeviceCleanup | null>(null);
  const [sent, setSent] = useState<SentMessage[]>([]);
  const [failed, setFailed] = useState(false);
  const [to, setTo] = useState('');
  const [text, setText] = useState('');
  const [media, setMedia] = useState<File | null>(null);
  const [push, setPush] = useState(true);
  // Ask for a new name instead: the text is the reason, shown on the
  // device, which can't use OpenTB until it gives one (components/AccessGate).
  const [rename, setRename] = useState(false);
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<{ ok: boolean; text: string } | null>(null);
  const picker = useRef<HTMLInputElement>(null);
  const preview = useObjectUrl(media);

  const load = useCallback(() => {
    fetchAdminDeviceList().then((r) => { setDevices(r.devices); setCleanup(r.cleanup); }).catch(() => setFailed(true));
    fetchSentMessages().then(setSent).catch(() => undefined);
  }, []);
  useEffect(load, [load]);

  // One entry per name: a person's browser and app, or two browsers, are
  // separate ids under one name (a browser can't know it's the same phone).
  const groups = new Map<string, AdminDevice[]>();
  for (const d of devices ?? []) groups.set(d.name, [...(groups.get(d.name) ?? []), d]);
  const members = groups.get(to) ?? [];
  // Names aren't unique (a phone model, "Android phone (Chrome)"): two
  // people can share one, so each device under a name can be left out.
  const [left, setLeft] = useState<Set<string>>(new Set());
  const chosen = members.filter((d) => !left.has(d.id));
  const target = chosen.length ? { name: to, push: chosen.some((d) => d.push) } : null;
  const tooBig = !!media && media.size > MAX_MEDIA_BYTES;
  const canSend = !!target && !busy && (rename ? !!text.trim() : (text.trim() || media) && !tooBig);
  const send = async () => {
    if (!canSend || !target) return;
    setBusy(true); setResult(null);
    if (rename) {
      try {
        for (const d of chosen) await askRename(d.id, text.trim());
        setText(''); setRename(false);
        setResult({ ok: true, text: t('Asked {name} for a new name. It can’t use OpenTB until it gives one.', { name: target.name }) });
      } catch {
        setResult({ ok: false, text: t('Couldn’t send. Try again.') });
      }
      setBusy(false);
      return;
    }
    try {
      let notified = 0;
      for (const d of chosen) notified += (await sendDeviceMessage(d.id, text.trim(), media, push && d.push)).notified;
      setText(''); setMedia(null);
      setResult({
        ok: true,
        text: notified > 0
          ? t('Sent to {name}, with a notification. It shows when OpenTB opens there.', { name: target.name })
          : t('Sent to {name}. It shows when OpenTB opens there.', { name: target.name }),
      });
      load();
    } catch {
      setResult({ ok: false, text: t('Couldn’t send. Try again.') });
    }
    setBusy(false);
  };
  const toggleKeep = (d: AdminDevice) => {
    setDevices((all) => all?.map((x) => (x.id === d.id ? { ...x, keep: !d.keep } : x)) ?? all);
    keepDevice(d.id, !d.keep).catch(load);
  };
  const confirmCleanup = () => { confirmDeviceCleanup().then(load).catch(load); };
  const day = new Intl.DateTimeFormat(lang === 'ro' ? 'ro-RO' : 'en-GB', { day: 'numeric', month: 'short', timeZone: 'Europe/Bucharest' });
  const seenText = (d: AdminDevice) => !d.last_seen ? t('not seen yet')
    : d.away_days === 0 ? t('seen today') : t('last seen {date}', { date: day.format(new Date(`${d.last_seen}T12:00:00Z`)) });

  const when = new Intl.DateTimeFormat(lang === 'ro' ? 'ro-RO' : 'en-GB', {
    day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit', timeZone: 'Europe/Bucharest',
  });
  if (!devices) {
    return <p className="px-1 text-[13px] text-[color:var(--color-text-3)]">{failed ? t('Only for admins.') : t('Loading…')}</p>;
  }
  const field = 'w-full bg-[color:var(--color-canvas-2)] border border-[color:var(--color-line)] focus:border-[color:var(--color-primary)] outline-none rounded-[12px] text-[14px] text-[color:var(--color-text-1)]';
  return (
    <div className="space-y-5">
      <section className="card p-3 space-y-3">
        <label className="block">
          <span className="block mb-1 text-[12px] font-semibold text-[color:var(--color-text-2)]">{t('To')}</span>
          <select value={to} onChange={(e) => { setTo(e.target.value); setLeft(new Set()); setResult(null); }} className={`${field} px-3 py-2.5`}>
            <option value="">{t('Pick a device')}</option>
            {[...groups].map(([name, ds]) => {
              const label = ds.length > 1 ? `${name} (${ds.length})` : name;
              return <option key={name} value={name}>{ds.some((d) => d.push) ? label : `${label} · ${t('no notifications')}`}</option>;
            })}
          </select>
        </label>
        {members.length > 0 && (
          <div className="rounded-[12px] bg-[color:var(--color-canvas-2)] divide-y divide-[color:var(--color-line-soft)]">
            {members.length > 1 && (
              <p className="px-3 pt-2 pb-1.5 text-[12px] text-[color:var(--color-text-3)]">
                {t('{n} devices use this name. They may belong to different people: untick “Send” for the ones that aren’t theirs.', { n: members.length })}
              </p>
            )}
            {members.map((d) => (
              <div key={d.id} className="flex items-center gap-3 px-3 min-h-[44px] text-[13px]">
                <span className="min-w-0 flex-1 text-[color:var(--color-text-1)]">
                  {d.kind ? KIND_LABEL[d.kind] : t('Device')} <span className="text-[color:var(--color-text-3)]">· {seenText(d)}</span>
                </span>
                {members.length > 1 && (
                  <label className="shrink-0 inline-flex items-center gap-1.5 cursor-pointer">
                    <span className="text-[12px] text-[color:var(--color-text-2)]">{t('Send')}</span>
                    <input type="checkbox" checked={!left.has(d.id)}
                      onChange={() => setLeft((s) => { const n = new Set(s); if (n.has(d.id)) n.delete(d.id); else n.add(d.id); return n; })}
                      className="w-5 h-5 accent-[color:var(--color-primary)]" />
                  </label>
                )}
                <label className="shrink-0 inline-flex items-center gap-1.5 cursor-pointer">
                  <span className="text-[12px] text-[color:var(--color-text-2)]">{t('Keep')}</span>
                  <input type="checkbox" checked={d.keep} onChange={() => toggleKeep(d)}
                    aria-label={t('Keep {name}, never remove it', { name: d.name })}
                    className="w-5 h-5 accent-[color:var(--color-primary)]" />
                </label>
              </div>
            ))}
          </div>
        )}
        <textarea
          value={text}
          onChange={(e) => { setText(e.target.value.slice(0, MAX_TEXT)); setResult(null); }}
          rows={3}
          maxLength={MAX_TEXT}
          placeholder={rename ? t('Why it needs a new name (shown on the device)') : t('Your message (optional with a picture)')}
          aria-label={t('Message')}
          className={`${field} p-3 resize-y`}
        />
        <label className="flex items-start gap-2 text-[13px] text-[color:var(--color-text-1)] cursor-pointer">
          <input type="checkbox" checked={rename} onChange={(e) => { setRename(e.target.checked); setResult(null); }}
            className="mt-0.5 w-4 h-4 accent-[color:var(--color-primary)]" />
          <span>
            {t('Ask for a new name')}
            <span className="block text-[12px] text-[color:var(--color-text-3)]">{t('The device shows your message and can’t use OpenTB until it gives a different name.')}</span>
          </span>
        </label>
        {!rename && media && (
          <div className="flex items-center gap-3 rounded-[12px] bg-[color:var(--color-canvas-2)] p-2">
            {preview && <img src={preview} alt="" className="w-16 h-16 object-cover rounded-[8px]" />}
            <span className="min-w-0 flex-1">
              <span className="block truncate text-[13px] text-[color:var(--color-text-1)]">{media.name}</span>
              <span className={`block text-[12px] ${tooBig ? 'text-[color:var(--color-danger)] font-semibold' : 'text-[color:var(--color-text-3)]'}`}>
                {tooBig ? t('Pictures can be 10 MB at most.') : `${(media.size / (1024 * 1024)).toFixed(1)} MB`}
              </span>
            </span>
            <button type="button" onClick={() => setMedia(null)} aria-label={t('Remove {name}', { name: media.name })}
              className="shrink-0 w-9 h-9 rounded-full flex items-center justify-center text-[color:var(--color-text-2)] hover:bg-[color:var(--color-surface-2)]">×</button>
          </div>
        )}
        {!rename && <div className="flex flex-wrap items-center gap-3">
          <input ref={picker} type="file" accept={MEDIA_ACCEPT} className="hidden"
            onChange={(e) => { const f = e.target.files?.[0]; if (f) { setMedia(f); setResult(null); } e.target.value = ''; }} />
          <button type="button" onClick={() => picker.current?.click()}
            className="inline-flex items-center gap-1.5 rounded-full border border-dashed border-[color:var(--color-line)] px-3 py-1.5 text-[13px] font-semibold text-[color:var(--color-text-1)] hover:border-[color:var(--color-primary)]">
            {media ? t('Change picture') : t('Add a GIF or picture')}
          </button>
          <label className={`inline-flex items-center gap-2 text-[13px] ${target && !target.push ? 'opacity-50' : ''} text-[color:var(--color-text-1)]`}>
            <input type="checkbox" checked={push && (!target || target.push)} disabled={!!target && !target.push}
              onChange={(e) => setPush(e.target.checked)} className="w-4 h-4 accent-[color:var(--color-primary)]" />
            {t('Also send a notification')}
          </label>
        </div>}
        <div className="flex items-center gap-3">
          <p role="status" className={`min-w-0 flex-1 text-[12px] ${result ? (result.ok ? 'text-[color:var(--color-ok)]' : 'text-[color:var(--color-danger)]') : 'text-[color:var(--color-text-3)]'}`}>
            {result ? result.text
              : rename ? t('It shows full screen on that device, which then can’t use OpenTB until it gives a new name.')
              : target && !target.push ? t('This device has notifications off: the message shows the next time OpenTB opens there.')
                : t('It shows full screen the next time OpenTB opens on that device.')}
          </p>
          <button type="button" onClick={send} disabled={!canSend} className="btn-primary shrink-0 px-4 py-2 text-[13px]">
            {busy ? t('Sending…') : t('Send')}
          </button>
        </div>
      </section>

      {cleanup?.blocked ? (
        <section className="card p-3 space-y-2 border border-[color:var(--color-warn)]">
          <p className="text-[13px] text-[color:var(--color-text-1)]">
            {t('The clean-up wants to remove {n} unused devices at once. That is more than usual, so it is waiting for you.', { n: cleanup.blocked.count })}
          </p>
          <button type="button" onClick={confirmCleanup} className="btn-primary px-4 py-2 text-[13px]">{t('Remove them')}</button>
        </section>
      ) : cleanup && (
        <p className="px-1 text-[12px] leading-relaxed text-[color:var(--color-text-3)]">
          {t('Devices not seen for {days} days of use are removed by themselves ({one} if seen on one day only). Removed in the last 30 days: {n}.', { days: cleanup.limit, one: cleanup.one_day_limit, n: cleanup.removed_30d })}
        </p>
      )}

      {sent.length > 0 && (
        <section>
          <h2 className="px-1 mb-2 text-[12px] font-semibold text-[color:var(--color-text-3)]">{t('Sent')}</h2>
          <ul className="space-y-2">
            {sent.map((m) => (
              <SentRow key={m.id} m={m} when={when} onDeleted={() => setSent((s) => s.filter((x) => x.id !== m.id))} />
            ))}
          </ul>
        </section>
      )}
    </div>
  );
}

function SentRow({ m, when, onDeleted }: { m: SentMessage; when: Intl.DateTimeFormat; onDeleted: () => void }) {
  const t = useT();
  const [showPic, setShowPic] = useState(false);
  const media = useMediaUrl(showPic && m.media ? m.id : null, true);
  return (
    <li className="card px-4 py-3 space-y-1.5">
      <p className="flex flex-wrap items-baseline gap-x-2 text-[12px] text-[color:var(--color-text-3)]">
        <span className="font-semibold text-[color:var(--color-text-1)]">{m.to_name ?? m.to.slice(-6)}</span>
        <span>{when.format(new Date(m.at))}</span>
        {m.by && <span>{t('from {name}', { name: m.by })}</span>}
        <span className={m.seen_at ? 'text-[color:var(--color-ok)] font-semibold' : 'font-semibold'}>
          {m.seen_at ? t('Seen {time}', { time: when.format(new Date(m.seen_at)) }) : t('Not seen yet')}
        </span>
      </p>
      {m.text && <p className="text-[14px] whitespace-pre-wrap break-words text-[color:var(--color-text-1)]">{m.text}</p>}
      <div className="flex flex-wrap items-center gap-2 pt-0.5">
        {m.media && (
          <button type="button" onClick={() => setShowPic((v) => !v)}
            className="rounded-full border border-[color:var(--color-line)] px-2.5 py-1 text-[12px] text-[color:var(--color-text-1)] hover:border-[color:var(--color-primary)]">
            {showPic ? t('Hide picture') : t('Show picture')}
          </button>
        )}
        {!m.seen_at && (
          <button type="button" onClick={() => deleteSentMessage(m.id).then(onDeleted).catch(() => undefined)}
            className="rounded-full border border-[color:var(--color-line)] px-2.5 py-1 text-[12px] text-[color:var(--color-danger)] hover:border-[color:var(--color-danger)]">
            {t('Take back')}
          </button>
        )}
      </div>
      {showPic && media.url && <img src={media.url} alt="" className="max-h-48 rounded-[8px]" />}
    </li>
  );
}

function useObjectUrl(file: File | null): string | null {
  const [url, setUrl] = useState<string | null>(null);
  useEffect(() => {
    if (!file) { setUrl(null); return; }
    const u = URL.createObjectURL(file);
    setUrl(u);
    return () => URL.revokeObjectURL(u);
  }, [file]);
  return url;
}
