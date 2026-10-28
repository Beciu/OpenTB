import { useCallback, useEffect, useState } from 'react';
import {
  addAdminPerson, claimServer, deleteAdminLink, fetchAdminLinks, fetchAdminLog, fetchAdminPeople, makeAdminLink,
  removeAdminClient, removeAdminPerson,
  type AdminLink, type AdminLinkRow, type AdminLogEntry, type AdminPeople as People,
} from '../api';
import { KIND_LABEL, useAdminMe } from '../lib/admin';
import { ADMIN_LINKED, linkOutcome, linkUrl, redeemAdminLink, setAdminKey } from '../lib/adminKey';
import { androidBrowser, appLinkUrl, canOpenBrowser, openInBrowser } from '../lib/androidApp';
import { formatRelativeDate } from '../format';
import { useLocale, useT } from '../lib/i18n';

// Settings → Admins (backend services/admins): the people who run this
// server and the clients each uses it from, the Android app (APK) or a
// browser (PWA). Admin belongs to the person: the app and the browser on
// one phone are two clients of the same person, joined by a one-time
// link code, which the app hands to the phone's browser (and the browser
// to the app) by itself. The first person claims the server from its own
// network and is its owner; only the owner adds and removes people.
// Link codes last a month and stay listed: the time left, or who used
// each and under which device name; any can be deleted.

type Shown = AdminLink & { for: string | null };

export function AdminPeople() {
  const t = useT();
  const locale = useLocale();
  const me = useAdminMe();
  const [people, setPeople] = useState<People | null>(null);
  const [log, setLog] = useState<AdminLogEntry[] | null>(null);
  const [links, setLinks] = useState<AdminLinkRow[] | null>(null);
  const [notice, setNotice] = useState<{ ok: boolean; text: string } | null>(null);
  const [code, setCode] = useState<Shown | null>(null);
  const [busy, setBusy] = useState(false);
  const person = me.via === 'person' ? me.person : null;

  const reload = useCallback(() => {
    fetchAdminPeople().then(setPeople, () => setPeople(null));
    fetchAdminLog().then(setLog, () => setLog(null));
    fetchAdminLinks().then(setLinks, () => setLinks(null));
  }, []);
  useEffect(() => { if (person) reload(); }, [person, me.client, reload]);

  // A link this page was opened with, or that arrived since (lib/adminKey).
  useEffect(() => {
    const say = () => linkOutcome()?.then((r) => setNotice(r.ok
      ? { ok: true, text: t('This device is now linked to {name}’s admin.', { name: r.name }) }
      : { ok: false, text: errorText(t, r.code) }));
    say();
    window.addEventListener(ADMIN_LINKED, say);
    return () => window.removeEventListener(ADMIN_LINKED, say);
  }, [t]);

  const act = async (fn: () => Promise<unknown>) => {
    setBusy(true);
    try { await fn(); } catch (e) { setNotice({ ok: false, text: errorText(t, (e as { code?: string }).code ?? null) }); }
    setBusy(false);
  };
  const newCode = (forId: string | null) => act(async () => {
    const l = await makeAdminLink(forId ?? undefined);
    setCode({ ...l, for: forId });
    reload();
  });
  // The same phone's other client: a fresh code, handed over directly.
  const toBrowser = () => act(async () => { const l = await makeAdminLink(); openInBrowser(linkUrl(l.code)); reload(); });
  const toApp = () => act(async () => { const l = await makeAdminLink(); window.location.href = appLinkUrl(l.code); reload(); });

  const ago = (iso: string) => formatRelativeDate(Date.parse(iso), locale);

  return (
    <div className="space-y-5">
      {notice && (
        <p role="status" className={`card px-4 py-3 text-[13px] font-medium ${notice.ok ? 'text-[color:var(--color-primary-text)]' : 'text-[color:var(--color-danger)]'}`}>
          {notice.text}
        </p>
      )}

      {!person && <NotLinked me={me} onDone={(text) => setNotice({ ok: true, text })} onError={(text) => setNotice({ ok: false, text })} />}

      {person && (
        <>
          <Section title={t('This device')}>
            <p className="px-4 py-3 text-[13px] text-[color:var(--color-text-1)]">
              {t('Admin as {name}', { name: person.name })}
              {person.owner && <Badge>{t('Owner')}</Badge>}
            </p>
            {canOpenBrowser() && (
              <Action onClick={toBrowser} disabled={busy} title={t('Use admin in this phone’s browser')}
                text={t('Opens OpenTB in the browser, already linked to you. No code to type.')} />
            )}
            {androidBrowser() && (
              <Action onClick={toApp} disabled={busy} title={t('Use admin in the OpenTB app')}
                text={t('Opens the OpenTB app on this phone, already linked to you. Needs the app’s latest version.')} />
            )}
            <Action onClick={() => newCode(null)} disabled={busy} title={t('Link another device')}
              text={t('Shows a code to enter on your other phone or computer, in Settings → Admins.')} />
            {code && code.for === null && <CodeBox shown={code} onClose={() => setCode(null)} />}
          </Section>

          <LinkCodes links={links} meId={person.id} owner={person.owner} busy={busy}
            onDelete={(l) => {
              if (l.state === 'live' && !window.confirm(t('Delete this code? It stops working.'))) return;
              act(async () => { await deleteAdminLink(l.id); if (code?.id === l.id) setCode(null); reload(); });
            }} />

          <Section title={t('Admins')}>
            {people === null && <p className="px-4 py-3 text-[13px] text-[color:var(--color-text-3)]">{t('Loading…')}</p>}
            {people?.map((p) => (
              <div key={p.id} className="px-4 py-3 space-y-2">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <p className="text-[14px] font-semibold text-[color:var(--color-text-1)]">
                    {p.name}
                    {p.owner && <Badge>{t('Owner')}</Badge>}
                    {p.me && <Badge muted>{t('You')}</Badge>}
                  </p>
                  {person.owner && !p.owner && (
                    <span className="flex gap-2">
                      <button type="button" disabled={busy} onClick={() => newCode(p.id)} className="btn-secondary px-3 py-1 text-[12px]">
                        {t('Link code')}
                      </button>
                      <button type="button" disabled={busy}
                        onClick={() => { if (window.confirm(t('Remove {name} as an admin, on every device?', { name: p.name }))) act(async () => { await removeAdminPerson(p.id); reload(); }); }}
                        className="btn-secondary px-3 py-1 text-[12px] text-[color:var(--color-danger)]">
                        {t('Remove')}
                      </button>
                    </span>
                  )}
                </div>
                {code && code.for === p.id && <CodeBox shown={code} onClose={() => setCode(null)} />}
                {p.clients.length === 0 && (
                  <p className="text-[12px] text-[color:var(--color-text-3)]">{t('No device linked yet: give them a link code.')}</p>
                )}
                {p.clients.map((c) => (
                  <div key={c.id} className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1 pl-3 border-l-2 border-[color:var(--color-line)]">
                    <span className="min-w-0 flex-[1_1_12rem]">
                      <span className="block text-[13px] text-[color:var(--color-text-1)]">
                        {c.device_name ?? t('Unnamed device ({id})', { id: (c.device_id ?? c.id).slice(-6) })}
                        <span className="ml-1.5 px-1.5 py-px rounded-[6px] text-[10px] font-bold tracking-wide bg-[color:var(--color-surface-2)] text-[color:var(--color-text-2)]">
                          {KIND_LABEL[c.kind]}
                        </span>
                        {c.me && <Badge muted>{t('This device')}</Badge>}
                      </span>
                      <span className="block text-[11px] text-[color:var(--color-text-3)]">
                        {[c.host, t('last seen {when}', { when: ago(c.last_seen) })].filter(Boolean).join(' · ')}
                      </span>
                    </span>
                    {(p.me || person.owner) && (
                      <button type="button" disabled={busy}
                        onClick={() => {
                          const ask = c.me ? t('Stop being an admin on this device?') : t('Remove this device?');
                          if (!window.confirm(ask)) return;
                          act(async () => {
                            await removeAdminClient(c.id);
                            if (c.me) setAdminKey(null);
                            else reload();
                          });
                        }}
                        className="shrink-0 btn-secondary px-3 py-1 text-[12px]">
                        {c.me ? t('Sign out') : t('Remove')}
                      </button>
                    )}
                  </div>
                ))}
              </div>
            ))}
          </Section>

          {person.owner && <AddPerson busy={busy} onAdded={(l) => { setCode(l); reload(); }} act={act} />}

          <Section title={t('Home network')}>
            <p className="px-4 py-3 text-[12px] leading-relaxed text-[color:var(--color-text-2)]">
              {me.lan_admin
                ? t('On: every device on the server’s own network is an admin too, guests included. Turn it off with ADMIN_LAN=off in the server’s .env.')
                : t('Off: only the people above are admins. ADMIN_LAN=on in the server’s .env makes every device on its own network an admin too.')}
            </p>
          </Section>

          <Section title={t('Activity')}>
            {(log ?? []).length === 0 && <p className="px-4 py-3 text-[13px] text-[color:var(--color-text-3)]">{t('Nothing yet.')}</p>}
            {(log ?? []).slice(0, 40).map((e, i) => (
              <p key={`${e.at}-${i}`} className="px-4 py-2 text-[12px] text-[color:var(--color-text-2)]">
                <span className="text-[color:var(--color-text-1)]">{t(WHAT[e.what] ?? e.what)}</span>
                {e.target && <> · {e.target}</>}
                {e.by && <> · {t('by {name}', { name: e.by })}</>}
                <span className="block text-[11px] text-[color:var(--color-text-3)]">{ago(e.at)}</span>
              </p>
            ))}
          </Section>
        </>
      )}
    </div>
  );
}

const WHAT: Record<string, string> = {
  'owner claimed': 'Claimed the server',
  'link code made': 'Made a link code',
  'client linked': 'Linked a device',
  'client removed': 'Removed a device',
  'admin added': 'Added an admin',
  'admin removed': 'Removed an admin',
  'link code cancelled': 'Cancelled a link code',
  'link code deleted': 'Deleted a link code',
};

function errorText(t: ReturnType<typeof useT>, code: string | null): string {
  switch (code) {
    case 'CODE_INVALID': return t('That code doesn’t work: it was mistyped, already used or older than a month.');
    case 'TOO_MANY_TRIES': return t('Too many wrong codes. Try again in 15 minutes.');
    case 'ALREADY_CLAIMED': return t('Someone already runs this server: ask them for a link code.');
    case 'OWN_NETWORK_ONLY': return t('Claim the server from a device on its own network (at home).');
    case 'NAME_REQUIRED': return t('Type a name: letters, digits, spaces, dots and dashes.');
    case 'LAST_OWNER_CLIENT': return t('The owner keeps at least one device.');
    case 'OWNER_ONLY': return t('Only the owner can do that.');
    default: return t('Couldn’t reach the server. Try again.');
  }
}

// Not an admin person here yet: claim the server, or redeem a code.
function NotLinked({ me, onDone, onError }: {
  me: ReturnType<typeof useAdminMe>; onDone: (text: string) => void; onError: (text: string) => void;
}) {
  const t = useT();
  const [name, setName] = useState('');
  const [code, setCode] = useState('');
  const [busy, setBusy] = useState(false);
  const claim = async () => {
    setBusy(true);
    try {
      const r = await claimServer(name.trim());
      setAdminKey(r.key);
      onDone(t('You run this server now, as {name}.', { name: r.person.name }));
    } catch (e) { onError(errorText(t, (e as { code?: string }).code ?? null)); }
    setBusy(false);
  };
  const redeem = async () => {
    setBusy(true);
    const r = await redeemAdminLink(code);
    if (r.ok) { setCode(''); onDone(t('This device is now linked to {name}’s admin.', { name: r.name })); }
    else onError(errorText(t, r.code));
    setBusy(false);
  };
  return (
    <>
      {me.via === 'lan' && (
        <p className="card px-4 py-3 text-[12px] leading-relaxed text-[color:var(--color-warn)]">
          {t('This device is an admin because it is on the server’s own network (ADMIN_LAN). Link it to an admin person to see and manage the admins.')}
        </p>
      )}
      {me.can_claim && (
        <Section title={t('Claim this server')}>
          <form className="px-4 py-3 space-y-2" onSubmit={(e) => { e.preventDefault(); if (name.trim()) claim(); }}>
            <p className="text-[12px] leading-relaxed text-[color:var(--color-text-2)]">
              {t('Nobody runs this server yet. Claim it from this device and you become its owner: you add the other admins and link your own app and browsers.')}
            </p>
            <Input value={name} onChange={setName} placeholder={t('Your name')} label={t('Your name')} />
            <button type="submit" disabled={busy || !name.trim()} className="btn-primary px-4 py-2 text-[13px]">{t('Become the owner')}</button>
          </form>
        </Section>
      )}
      <Section title={t('Link code')}>
        <form className="px-4 py-3 space-y-2" onSubmit={(e) => { e.preventDefault(); if (code.trim()) redeem(); }}>
          <p className="text-[12px] leading-relaxed text-[color:var(--color-text-2)]">
            {t('An admin can give this device admin rights: on one of their devices, Settings → Admins shows a code. It works once, for a month.')}
          </p>
          <Input value={code} onChange={(v) => setCode(v.toUpperCase())} placeholder="XXXX-XXXX-XXXX" label={t('Link code')} />
          <button type="submit" disabled={busy || !code.trim()} className="btn-primary px-4 py-2 text-[13px]">{t('Link this device')}</button>
        </form>
      </Section>
    </>
  );
}

function AddPerson({ busy, onAdded, act }: {
  busy: boolean; onAdded: (l: Shown) => void; act: (fn: () => Promise<unknown>) => Promise<void>;
}) {
  const t = useT();
  const [name, setName] = useState('');
  return (
    <Section title={t('Add an admin')}>
      <form className="px-4 py-3 space-y-2"
        onSubmit={(e) => { e.preventDefault(); if (name.trim()) act(async () => { const r = await addAdminPerson(name.trim()); setName(''); onAdded({ id: r.id, code: r.code, expires_at: r.expires_at, for: r.person.id }); }); }}>
        <p className="text-[12px] leading-relaxed text-[color:var(--color-text-2)]">
          {t('They get a link code to enter on their device, in Settings → Admins; then they link their other devices themselves.')}
        </p>
        <Input value={name} onChange={setName} placeholder={t('Their name')} label={t('Their name')} />
        <button type="submit" disabled={busy || !name.trim()} className="btn-primary px-4 py-2 text-[13px]">{t('Add')}</button>
      </form>
    </Section>
  );
}

// A link code: typed on the other device, or its link opened there.
function CodeBox({ shown, onClose }: { shown: AdminLink; onClose: () => void }) {
  const t = useT();
  const locale = useLocale();
  const [copied, setCopied] = useState(false);
  const url = linkUrl(shown.code);
  const until = new Date(shown.expires_at).toLocaleDateString(locale, { day: 'numeric', month: 'long' });
  return (
    <div className="mx-4 my-3 p-3 rounded-[12px] bg-[color:var(--color-surface-2)] space-y-2">
      <p className="text-center text-[22px] font-extrabold tracking-[0.12em] tabular-nums text-[color:var(--color-text-1)] select-all">{shown.code}</p>
      <p className="text-center text-[11px] text-[color:var(--color-text-3)]">{t('Works once, until {date}.', { date: until })}</p>
      <div className="flex flex-wrap justify-center gap-2">
        {navigator.clipboard && (
          <button type="button" className="btn-secondary px-3 py-1 text-[12px]"
            onClick={() => navigator.clipboard.writeText(url).then(() => setCopied(true), () => {})}>
            {copied ? t('Link copied') : t('Copy the link')}
          </button>
        )}
        <button type="button" className="btn-secondary px-3 py-1 text-[12px]" onClick={onClose}>{t('Done')}</button>
      </div>
    </div>
  );
}

// Every link code made: live ones with the time left, used ones with who
// used them (the device's name, APK or PWA), expired ones; each can go.
function LinkCodes({ links, meId, owner, busy, onDelete }: {
  links: AdminLinkRow[] | null; meId: string; owner: boolean; busy: boolean; onDelete: (l: AdminLinkRow) => void;
}) {
  const t = useT();
  const locale = useLocale();
  const [copied, setCopied] = useState<string | null>(null);
  const left = (iso: string) => {
    const ms = Date.parse(iso) - Date.now();
    // An hour's grace, so a code made just now says 30 days, not 29.
    const days = Math.floor((ms + 3_600_000) / 86_400_000), hours = Math.floor(ms / 3_600_000), mins = Math.max(1, Math.ceil(ms / 60_000));
    return days >= 1 ? t(days === 1 ? '1 day left' : '{n} days left', { n: days })
      : hours >= 1 ? t('{n} h left', { n: hours })
      : t('{n} min left', { n: mins });
  };
  const when = (iso: string) => formatRelativeDate(Date.parse(iso), locale);
  return (
    <Section title={t('Link codes')}>
      {links === null && <p className="px-4 py-3 text-[13px] text-[color:var(--color-text-3)]">{t('Loading…')}</p>}
      {links?.length === 0 && (
        <p className="px-4 py-3 text-[13px] text-[color:var(--color-text-3)]">{t('No codes yet. Link another device makes one.')}</p>
      )}
      {links?.map((l) => (
        <div key={l.id} className="px-4 py-3 flex flex-wrap items-center justify-between gap-x-3 gap-y-2">
          <span className="min-w-0 flex-[1_1_13rem]">
            <span className={`block font-mono text-[15px] font-bold tracking-[0.08em] select-all ${l.state === 'live' ? 'text-[color:var(--color-text-1)]' : 'text-[color:var(--color-text-3)] line-through'}`}>
              {l.code}
            </span>
            {owner && l.person.id !== meId && (
              <span className="block text-[11px] text-[color:var(--color-text-3)]">{t('For {name}', { name: l.person.name })}</span>
            )}
            <span className={`block text-[12px] ${l.state === 'live' ? 'text-[color:var(--color-primary-text)]' : 'text-[color:var(--color-text-2)]'}`}>
              {l.state === 'live' && left(l.expires_at)}
              {l.state === 'expired' && t('Expired {when}', { when: when(l.expires_at) })}
              {l.state === 'used' && l.used && t('Used {when} by {device} ({kind})', {
                when: when(l.used.at),
                device: l.used.device_name ?? t('an unnamed device'),
                kind: KIND_LABEL[l.used.kind],
              })}
            </span>
          </span>
          <span className="shrink-0 flex gap-2">
            {l.state === 'live' && navigator.clipboard && (
              <button type="button" className="btn-secondary px-3 py-1 text-[12px]"
                onClick={() => navigator.clipboard.writeText(linkUrl(l.code)).then(() => setCopied(l.id), () => {})}>
                {copied === l.id ? t('Link copied') : t('Copy the link')}
              </button>
            )}
            <button type="button" disabled={busy} onClick={() => onDelete(l)}
              className="btn-secondary px-3 py-1 text-[12px] text-[color:var(--color-danger)]">
              {t('Delete')}
            </button>
          </span>
        </div>
      ))}
    </Section>
  );
}

function Section({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <section>
      <h2 className="px-1 mb-2 text-[12px] font-semibold text-[color:var(--color-text-3)]">{title}</h2>
      <div className="card divide-y divide-[color:var(--color-line-soft)]">{children}</div>
    </section>
  );
}

function Action({ title, text, onClick, disabled }: { title: string; text: string; onClick: () => void; disabled?: boolean }) {
  return (
    <button type="button" onClick={onClick} disabled={disabled}
      className="w-full px-4 py-3 text-left hover:bg-[color:var(--color-surface-2)] transition-colors disabled:opacity-60">
      <span className="block text-[14px] font-medium text-[color:var(--color-primary-text)]">{title}</span>
      <span className="mt-0.5 block text-[12px] leading-snug text-[color:var(--color-text-2)]">{text}</span>
    </button>
  );
}

function Badge({ children, muted = false }: { children: React.ReactNode; muted?: boolean }) {
  return (
    <span className={`ml-2 px-1.5 py-px rounded-[6px] text-[10px] font-bold uppercase tracking-wide align-[1px] ${muted
      ? 'bg-[color:var(--color-surface-2)] text-[color:var(--color-text-3)]'
      : 'bg-[rgb(251_191_36/0.15)] text-[color:var(--color-warn)]'}`}>
      {children}
    </span>
  );
}

function Input({ value, onChange, placeholder, label }: { value: string; onChange: (v: string) => void; placeholder: string; label: string }) {
  return (
    <input
      value={value}
      onChange={(e) => onChange(e.target.value.replace(/[’‘`]/g, "'").slice(0, 40))}
      placeholder={placeholder}
      aria-label={label}
      maxLength={40}
      autoComplete="off"
      className="
        w-full bg-[color:var(--color-canvas-2)]
        border border-[color:var(--color-line)] focus:border-[color:var(--color-primary)]
        outline-none rounded-[12px] py-2.5 px-4
        text-[15px] text-[color:var(--color-text-1)] placeholder:text-[color:var(--color-text-3)]
      "
    />
  );
}
