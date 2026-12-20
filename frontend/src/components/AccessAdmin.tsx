import { useCallback, useEffect, useState } from 'react';
import {
  cancelRenameRequest, cancelUserInvite, fetchAccessAdmin, newAccessKey, newUserInvite, revokeAccessKey, type AccessAdmin as Data,
} from '../api';
import { userInviteUrl } from '../lib/access';
import { CodeBox } from './AdminPeople';
import { useLocale, useT } from '../lib/i18n';

// Settings → Admins, for a signed-in admin (backend routes/access): user
// invites for new devices, access keys for programs such as the LED
// board, and the devices asked for a new name.

export function AccessAdmin() {
  const t = useT();
  const locale = useLocale();
  const [data, setData] = useState<Data | null>(null);
  const [invite, setInvite] = useState<{ code: string; expires_at: string } | null>(null);
  const [key, setKey] = useState<{ key: string; header: string; label: string } | null>(null);
  const [label, setLabel] = useState('');
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);
  const load = useCallback(() => { fetchAccessAdmin().then(setData, () => setFailed(true)); }, []);
  useEffect(load, [load]);
  const act = async (fn: () => Promise<unknown>) => {
    setBusy(true);
    try { await fn(); } catch { setFailed(true); }
    setBusy(false);
    load();
  };
  const date = (iso: string) => new Date(iso).toLocaleString(locale, { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });
  if (!data) return failed ? null : <p className="px-1 text-[13px] text-[color:var(--color-text-3)]">{t('Loading…')}</p>;

  return (
    <div className="space-y-5">
      <section className="card p-3 space-y-3">
        <h3 className="text-[15px] font-semibold text-[color:var(--color-text-1)]">{t('Invites for new devices')}</h3>
        <p className="text-[12px] leading-snug text-[color:var(--color-text-2)]">
          {t('A device that hasn’t used this server before needs an invite. Each invite works once, on one device, for 7 days. It lets the device use the app. It doesn’t make anyone an admin.')}
        </p>
        {invite ? (
          <CodeBox
            value={invite.code}
            note={t('Works once, until {date}. Shown only now.', { date: date(invite.expires_at) })}
            copy={userInviteUrl(invite.code)}
            copyLabel={t('Copy the link')}
            copiedLabel={t('Link copied')}
            onDone={() => setInvite(null)}
          />
        ) : (
          <button type="button" disabled={busy} className="btn-primary px-4 py-2 text-[13px]"
            onClick={() => act(async () => setInvite(await newUserInvite()))}>
            {t('New invite')}
          </button>
        )}
        {data.invites.map((i) => (
          <Item key={i.id} title={t('Open invite, made by {name}', { name: i.by })} sub={t('Works until {date}', { date: date(i.expires_at) })}
            action={t('Cancel')} busy={busy} onAction={() => act(() => cancelUserInvite(i.id))} />
        ))}
      </section>

      <section className="card p-3 space-y-3">
        <h3 className="text-[15px] font-semibold text-[color:var(--color-text-1)]">{t('Keys for programs')}</h3>
        <p className="text-[12px] leading-snug text-[color:var(--color-text-2)]">
          {t('A program with no device, such as an LED arrivals board or a script, uses a key instead of an invite. It works until you revoke it.')}
        </p>
        {key ? (
          <CodeBox
            value={key.key}
            note={t('For {label}. Send it as the {header} header, or add ?key=… to the address. Shown only now.', { label: key.label, header: key.header })}
            copy={key.key}
            copyLabel={t('Copy the key')}
            copiedLabel={t('Copied')}
            onDone={() => setKey(null)}
          />
        ) : (
          <form className="flex flex-wrap gap-2" onSubmit={(e) => {
            e.preventDefault();
            const l = label.trim();
            if (l) void act(async () => { const r = await newAccessKey(l); setKey({ ...r, label: l }); setLabel(''); });
          }}>
            <input value={label} onChange={(e) => setLabel(e.target.value.slice(0, 40))} placeholder={t('What it’s for, e.g. LED board')}
              aria-label={t('What the key is for')}
              className="flex-1 min-w-[12rem] bg-[color:var(--color-canvas-2)] border border-[color:var(--color-line)] focus:border-[color:var(--color-primary)] outline-none rounded-[12px] px-3 py-2 text-[14px] text-[color:var(--color-text-1)]" />
            <button type="submit" disabled={busy || !label.trim()} className="btn-primary px-4 py-2 text-[13px]">{t('Make a key')}</button>
          </form>
        )}
        {data.keys.map((k) => (
          <Item key={k.id} title={k.label}
            sub={k.last_used ? t('Made by {name} · last used {date}', { name: k.by, date: date(k.last_used) }) : t('Made by {name} · not used yet', { name: k.by })}
            action={t('Revoke')} busy={busy} danger onAction={() => act(() => revokeAccessKey(k.id))} />
        ))}
      </section>

      {data.renames.length > 0 && (
        <section className="card p-3 space-y-3">
          <h3 className="text-[15px] font-semibold text-[color:var(--color-text-1)]">{t('Asked for a new name')}</h3>
          <p className="text-[12px] leading-snug text-[color:var(--color-text-2)]">
            {t('These devices can’t use OpenTB until they give a new name. To ask a device for one, go to Message a device.')}
          </p>
          {data.renames.map((r) => (
            <Item key={r.device} title={r.name ?? r.device} sub={t('{name}: “{message}”', { name: r.by, message: r.message })}
              action={t('Take back')} busy={busy} onAction={() => act(() => cancelRenameRequest(r.device))} />
          ))}
        </section>
      )}
    </div>
  );
}

function Item({ title, sub, action, onAction, busy, danger = false }: {
  title: string; sub: string; action: string; onAction: () => void; busy: boolean; danger?: boolean;
}) {
  return (
    <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1 pl-3 border-l-2 border-[color:var(--color-line)]">
      <span className="min-w-0 flex-[1_1_12rem]">
        <span className="block text-[13px] text-[color:var(--color-text-1)] break-words">{title}</span>
        <span className="block text-[11px] text-[color:var(--color-text-3)] break-words">{sub}</span>
      </span>
      <button type="button" disabled={busy} onClick={onAction}
        className={`shrink-0 btn-secondary px-3 py-1 text-[12px] ${danger ? 'text-[color:var(--color-danger)]' : ''}`}>
        {action}
      </button>
    </div>
  );
}
