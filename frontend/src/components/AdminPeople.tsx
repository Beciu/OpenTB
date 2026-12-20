import { useCallback, useEffect, useRef, useState } from 'react';
import {
  addAdminPerson, answerApproval, fetchAdminLog, fetchAdminPeople, fetchApprovals, newAdminInvite,
  refuseApproval, removeAdminPasskey, removeAdminPerson, removeAdminSession,
  type AdminApproval, type AdminInvite, type AdminLogEntry, type AdminPeople as People,
} from '../api';
import { KIND_LABEL, useAdminMe } from '../lib/admin';
import {
  AdminAuthError, addPasskey, askApproval, freshen, inviteUrl, passkeysHere, pendingInvite, signInWithPasskey,
  redeemCode, signOut, waitForApproval, type Request,
} from '../lib/adminAuth';
import { formatRelativeDate } from '../format';
import { useLocale, useT } from '../lib/i18n';

// Settings → Admins (backend services/admins). Not signed in: a passkey
// (fingerprint, face, screen lock), or asking a device already signed in to
// approve this one (it picks the number shown here), or a one-time code (an
// invite, or the server's setup code). Signed in: the requests waiting for
// an answer, everyone's passkeys and signed-in devices, invites (owner),
// and the activity log. Risky changes ask for the fingerprint first.

type T = ReturnType<typeof useT>;
type Shown = AdminInvite & { for: string; name: string };

export function AdminPeople() {
  const t = useT();
  const me = useAdminMe();
  const [notice, setNotice] = useState<{ ok: boolean; text: string } | null>(null);
  const say = (ok: boolean, text: string) => setNotice({ ok, text });
  return (
    <div className="space-y-5">
      {notice && (
        <p role="status" className={`card px-4 py-3 text-[13px] font-medium ${notice.ok ? 'text-[color:var(--color-primary-text)]' : 'text-[color:var(--color-danger)]'}`}>
          {notice.text}
        </p>
      )}
      {me.admin && me.person
        ? <SignedIn me={me} say={say} />
        : <SignIn unclaimed={me.unclaimed} say={say} t={t} />}
    </div>
  );
}

const codeOf = (e: unknown) => (e instanceof AdminAuthError ? e.code : (e as { code?: string })?.code ?? null);

function errorText(t: T, code: string | null): string {
  switch (code) {
    case 'CODE_INVALID': return t('That code doesn’t work: it was mistyped, already used or has expired.');
    case 'TOO_MANY_TRIES': return t('Too many wrong tries. Try again in 15 minutes.');
    case 'NAME_REQUIRED': return t('Type a name: letters, digits, spaces, dots and dashes.');
    case 'PASSKEY_REFUSED': return t('That passkey isn’t an admin’s on this server.');
    case 'PASSKEY_FAILED': return t('The passkey didn’t work on this device. Try again, or ask another device to approve this one.');
    case 'PASSKEY_EXISTS': return t('This device already has a passkey for you.');
    case 'PASSKEYS_UNAVAILABLE': return t('Passkeys work only at the server’s https address.');
    case 'FRESH_REQUIRED': return t('This needs your fingerprint on a device with a passkey.');
    case 'WRONG_NUMBER': return t('Wrong number: the request was refused. The device can ask again.');
    case 'NO_ADMINS': return t('Nobody runs this server yet: use the setup code from the server.');
    case 'TOO_MANY_REQUESTS': return t('Too many requests waiting. Try again in two minutes.');
    case 'LAST_OWNER_PASSKEY': return t('The owner keeps at least one passkey.');
    case 'OWNER_ONLY': return t('Only the owner can do that.');
    case 'NOT_FOUND': return t('That is gone already.');
    default: return t('Couldn’t reach the server. Try again.');
  }
}

/* ---- Not signed in ---- */

function SignIn({ unclaimed, say, t }: { unclaimed: boolean; say: (ok: boolean, text: string) => void; t: T }) {
  const [busy, setBusy] = useState(false);
  const [asking, setAsking] = useState<Request | null>(null);
  const stop = useRef<AbortController | null>(null);
  useEffect(() => () => stop.current?.abort(), []);
  const canPasskey = passkeysHere();

  const passkey = async () => {
    setBusy(true);
    try { await signInWithPasskey(); } catch (e) { say(false, errorText(t, codeOf(e))); }
    setBusy(false);
  };
  const ask = async () => {
    setBusy(true);
    try {
      const r = await askApproval();
      setAsking(r);
      stop.current = new AbortController();
      const end = await waitForApproval(r, stop.current.signal);
      if (end === 'approved') say(true, t('Signed in.'));
      else if (end === 'denied') say(false, t('The request was refused.'));
      else if (end === 'expired') say(false, t('Nobody answered in time. Ask again.'));
    } catch (e) { say(false, errorText(t, codeOf(e))); }
    setAsking(null);
    setBusy(false);
  };

  return (
    <>
      {!unclaimed && (
        <Section title={t('Sign in')}>
          {canPasskey && (
            <Action onClick={passkey} disabled={busy} title={t('Sign in with a passkey')}
              text={t('With your fingerprint, face or screen lock. No password. Passkey on your phone? Choose the phone in the window that opens.')} />
          )}
          {!asking && (
            <Action onClick={ask} disabled={busy} title={t('Ask another device to approve this one')}
              text={t('For a device without your passkey. On a device where you’re signed in, you pick the number shown here.')} />
          )}
          {asking && (
            <div className="px-4 py-4 text-center space-y-2">
              <p className="text-[12px] text-[color:var(--color-text-2)]">
                {t('On a device where you’re signed in, open Settings → Admins and pick this number:')}
              </p>
              <p className="text-[44px] font-extrabold tabular-nums tracking-[0.08em] text-[color:var(--color-text-1)]">{asking.number}</p>
              <Countdown until={asking.expires_at} t={t} />
              <button type="button" className="btn-secondary px-3 py-1 text-[12px]" onClick={() => stop.current?.abort()}>{t('Cancel')}</button>
            </div>
          )}
        </Section>
      )}
      <CodeForm unclaimed={unclaimed} say={say} t={t} />
    </>
  );
}

function Countdown({ until, t }: { until: string; t: T }) {
  const [, tick] = useState(0);
  useEffect(() => { const id = setInterval(() => tick((n) => n + 1), 1000); return () => clearInterval(id); }, []);
  const s = Math.max(0, Math.round((Date.parse(until) - Date.now()) / 1000));
  return <p className="text-[11px] text-[color:var(--color-text-3)] tabular-nums">{t('{s} s left', { s })}</p>;
}

function CodeForm({ unclaimed, say, t }: { unclaimed: boolean; say: (ok: boolean, text: string) => void; t: T }) {
  const [code, setCode] = useState(pendingInvite() ?? '');
  const [name, setName] = useState('');
  const [busy, setBusy] = useState(false);
  const submit = async () => {
    setBusy(true);
    try {
      const r = await redeemCode(code, unclaimed ? name.trim() : undefined);
      setCode('');
      say(true, r.what === 'setup'
        ? t('You run this server now, as {name}. Add a passkey to sign in next time.', { name: r.person.name })
        : t('Signed in as {name}. Add a passkey to sign in next time.', { name: r.person.name }));
    } catch (e) { say(false, errorText(t, codeOf(e))); }
    setBusy(false);
  };
  return (
    <Section title={unclaimed ? t('Set up this server') : t('Use a code')}>
      <form className="px-4 py-3 space-y-2" onSubmit={(e) => { e.preventDefault(); if (code.trim() && (!unclaimed || name.trim())) submit(); }}>
        <p className="text-[12px] leading-relaxed text-[color:var(--color-text-2)]">
          {unclaimed
            ? t('Nobody runs this server yet. Its setup code is in the server’s log (docker compose logs backend). Whoever enters it becomes the owner.')
            : t('An invite from the owner, or an owner code made at the server. Each works once.')}
        </p>
        <Input value={code} onChange={(v) => setCode(v.toUpperCase())} placeholder="XXXX-XXXX-XXXX" label={t('Code')} />
        {unclaimed && <Input value={name} onChange={setName} placeholder={t('Your name')} label={t('Your name')} />}
        <button type="submit" disabled={busy || !code.trim() || (unclaimed && !name.trim())} className="btn-primary px-4 py-2 text-[13px]">
          {unclaimed ? t('Become the owner') : t('Sign in')}
        </button>
      </form>
    </Section>
  );
}

/* ---- Signed in ---- */

function SignedIn({ me, say }: { me: ReturnType<typeof useAdminMe>; say: (ok: boolean, text: string) => void }) {
  const t = useT();
  const locale = useLocale();
  const [people, setPeople] = useState<People | null>(null);
  const [log, setLog] = useState<AdminLogEntry[] | null>(null);
  const [requests, setRequests] = useState<AdminApproval[]>([]);
  const [invite, setInvite] = useState<Shown | null>(null);
  const [busy, setBusy] = useState(false);
  const person = me.person!;
  const session = me.session!;
  const canPasskey = passkeysHere();

  const reload = useCallback(() => {
    fetchAdminPeople().then(setPeople, () => setPeople(null));
    fetchAdminLog().then(setLog, () => setLog(null));
  }, []);
  useEffect(() => { reload(); }, [reload, session.id, me.passkeys]);
  // Requests waiting for an answer, every 3 s while this page is open.
  useEffect(() => {
    const ask = () => fetchApprovals().then(setRequests, () => {});
    ask();
    const id = setInterval(ask, 3000);
    return () => clearInterval(id);
  }, []);

  // A risky change: done, or after the fingerprint when the server asks for it.
  const act = async (fn: () => Promise<unknown>, okText?: string) => {
    setBusy(true);
    try {
      try { await fn(); } catch (e) {
        if (codeOf(e) !== 'FRESH_REQUIRED' || !canPasskey || me.passkeys_here === 0) throw e;
        if (!(await freshen())) { setBusy(false); return; }
        await fn();
      }
      if (okText) say(true, okText);
    } catch (e) { say(false, errorText(t, codeOf(e))); }
    setBusy(false);
    reload();
  };
  const ago = (iso: string) => formatRelativeDate(Date.parse(iso), locale);
  const until = new Date(session.until).toLocaleDateString(locale, { day: 'numeric', month: 'long' });

  return (
    <>
      {requests.length > 0 && (
        <Section title={t('Waiting for your answer')}>
          {requests.map((r) => (
            <div key={r.id} className="px-4 py-3 space-y-2">
              <p className="text-[13px] text-[color:var(--color-text-1)]">
                {t('{device} asks to sign in as you', { device: r.label })}
                <Kind kind={r.kind} />
              </p>
              <p className="text-[12px] text-[color:var(--color-text-2)]">
                {t('Pick the number that device shows. Not yours? Refuse it.')}
                {r.ip && <span className="block text-[11px] text-[color:var(--color-text-3)]">{r.ip}</span>}
              </p>
              <div className="flex flex-wrap gap-2">
                {r.choices.map((n) => (
                  <button key={n} type="button" disabled={busy}
                    onClick={() => act(() => answerApproval(r.id, n), t('Approved.'))}
                    className="btn-secondary px-4 py-2 text-[18px] font-bold tabular-nums">{n}</button>
                ))}
                <button type="button" disabled={busy} onClick={() => act(() => refuseApproval(r.id), t('Refused.'))}
                  className="btn-secondary px-3 py-2 text-[12px] text-[color:var(--color-danger)]">{t('Refuse')}</button>
              </div>
            </div>
          ))}
        </Section>
      )}

      <Section title={t('This device')}>
        <p className="px-4 py-3 text-[13px] text-[color:var(--color-text-1)]">
          {t('Signed in as {name}', { name: person.name })}
          {person.owner && <Badge>{t('Owner')}</Badge>}
          <span className="block text-[11px] text-[color:var(--color-text-3)]">
            {session.how === 'legacy'
              ? (me.passkeys_here === 0
                ? t('With the old admin key, until {date}. Add a passkey to stay signed in.', { date: until })
                : t('With the old admin key, until {date}. After that, sign in with your passkey.', { date: until }))
              : t('Signed out on {date} if not used before then.', { date: until })}
          </span>
        </p>
        {canPasskey && me.passkeys_here === 0 && (
          <Action onClick={() => act(async () => { if (await addPasskey()) say(true, t('Passkey added. Next time, sign in with it.')); })} disabled={busy}
            title={t('Add a passkey')}
            text={t('Sign in with your fingerprint, face or screen lock. Your phone’s password manager keeps it on your other devices too.')} />
        )}
        {/* One passkey is enough: a phone's passkey signs in on any other device too. */}
        {canPasskey && me.passkeys_here > 0 && (
          <p className="px-4 py-3 text-[12px] leading-snug text-[color:var(--color-text-2)]">
            {t('You don’t need a passkey on every device. To sign in here, choose your phone in the passkey window and confirm on the phone.')}
            {' '}
            <button type="button" disabled={busy} className="underline text-[color:var(--color-text-3)] disabled:opacity-60"
              onClick={() => act(async () => { if (await addPasskey()) say(true, t('Passkey added. Next time, sign in with it.')); })}>
              {t('Add one on this device anyway')}
            </button>
          </p>
        )}
        {!canPasskey && me.passkeys === 0 && (
          <p className="px-4 py-3 text-[12px] leading-relaxed text-[color:var(--color-warn)]">
            {t('You have no passkey yet. Open OpenTB at the server’s https address in a browser to add one; without it, only the server’s owner code lets you back in.')}
          </p>
        )}
        <Action onClick={() => { void signOut(); }} disabled={busy} title={t('Sign out')} text={t('On this device only.')} />
      </Section>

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
                  <button type="button" disabled={busy}
                    onClick={() => act(async () => { const r = await newAdminInvite(p.id); setInvite({ ...r, for: p.id, name: p.name }); })}
                    className="btn-secondary px-3 py-1 text-[12px]">{t('New invite')}</button>
                  <button type="button" disabled={busy}
                    onClick={() => { if (window.confirm(t('Remove {name} as an admin, on every device?', { name: p.name }))) act(() => removeAdminPerson(p.id)); }}
                    className="btn-secondary px-3 py-1 text-[12px] text-[color:var(--color-danger)]">{t('Remove')}</button>
                </span>
              )}
            </div>
            {invite?.for === p.id && <InviteBox shown={invite} onClose={() => setInvite(null)} />}
            {p.invite_until && invite?.for !== p.id && (
              <p className="text-[11px] text-[color:var(--color-text-3)]">{t('An invite is open until {when}.', { when: new Date(p.invite_until).toLocaleString(locale, { weekday: 'short', hour: '2-digit', minute: '2-digit' }) })}</p>
            )}
            {p.passkeys.length === 0 && p.sessions.length === 0 && (
              <p className="text-[12px] text-[color:var(--color-text-3)]">{t('Not signed in anywhere yet.')}</p>
            )}
            {p.passkeys.map((k) => (
              <Row key={k.id} title={<>{t('Passkey from {device}', { device: k.label })}</>}
                sub={[k.rp, k.last_used ? t('used {when}', { when: ago(k.last_used) }) : null].filter(Boolean).join(' · ')}
                action={(p.me || person.owner) ? t('Remove') : null} danger busy={busy}
                onAction={() => { if (window.confirm(t('Remove this passkey? The devices signed in with it are signed out.'))) act(() => removeAdminPasskey(k.id)); }} />
            ))}
            {p.sessions.map((s) => (
              <Row key={s.id}
                title={<>{s.label}<Kind kind={s.kind} />{s.me && <Badge muted>{t('This device')}</Badge>}</>}
                sub={[t(HOW[s.how]), s.host, t('last seen {when}', { when: ago(s.last_seen) })].filter(Boolean).join(' · ')}
                action={(p.me || person.owner) ? t('Sign out') : null} busy={busy}
                onAction={() => (s.me ? void signOut() : act(() => removeAdminSession(s.id)))} />
            ))}
          </div>
        ))}
      </Section>

      {person.owner && <AddPerson busy={busy} t={t} onAdd={(name) => act(async () => {
        const r = await addAdminPerson(name);
        setInvite({ code: r.code, expires_at: r.expires_at, for: r.person.id, name: r.person.name });
      })} />}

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
  );
}

const HOW: Record<string, string> = {
  passkey: 'passkey',
  approved: 'approved by another device',
  code: 'one-time code',
  legacy: 'old admin key',
};

const WHAT: Record<string, string> = {
  'server set up': 'Set up the server',
  'setup code used': 'Used an owner code from the server',
  'signed in': 'Signed in with a passkey',
  'signed out': 'Signed out',
  'passkey added': 'Added a passkey',
  'passkey removed': 'Removed a passkey',
  'device approved': 'Approved a device',
  'device refused': 'Refused a device',
  'device refused (wrong number)': 'Refused a device (wrong number)',
  'device signed out': 'Signed a device out',
  'invite made': 'Made an invite',
  'invite used': 'Used an invite',
  'old key swapped': 'Moved from the old admin key',
  'admin added': 'Added an admin',
  'admin removed': 'Removed an admin',
  // Before 0.6.0.
  'owner claimed': 'Claimed the server',
  'link code made': 'Made a link code',
  'client linked': 'Linked a device',
  'client removed': 'Removed a device',
  'link code cancelled': 'Cancelled a link code',
  'link code deleted': 'Deleted a link code',
};

function AddPerson({ busy, onAdd, t }: { busy: boolean; onAdd: (name: string) => void; t: T }) {
  const [name, setName] = useState('');
  return (
    <Section title={t('Add an admin')}>
      <form className="px-4 py-3 space-y-2" onSubmit={(e) => { e.preventDefault(); if (name.trim()) { onAdd(name.trim()); setName(''); } }}>
        <p className="text-[12px] leading-relaxed text-[color:var(--color-text-2)]">
          {t('They get an invite link that works once, for a day. They open it, sign in and add their own passkey.')}
        </p>
        <Input value={name} onChange={setName} placeholder={t('Their name')} label={t('Their name')} />
        <button type="submit" disabled={busy || !name.trim()} className="btn-primary px-4 py-2 text-[13px]">{t('Add')}</button>
      </form>
    </Section>
  );
}

// An invite: its link sent to the new admin, or its code typed on their device.
function InviteBox({ shown, onClose }: { shown: Shown; onClose: () => void }) {
  const t = useT();
  const locale = useLocale();
  const until = new Date(shown.expires_at).toLocaleString(locale, { weekday: 'short', hour: '2-digit', minute: '2-digit' });
  return (
    <CodeBox
      value={shown.code}
      note={t('For {name}. Works once, until {date}. Shown only now.', { name: shown.name, date: until })}
      copy={inviteUrl(shown.code)}
      copyLabel={t('Copy the link')}
      copiedLabel={t('Link copied')}
      onDone={onClose}
    />
  );
}

/** A new code or key, shown once, with a button that copies it (or its link). Also AccessAdmin's. */
export function CodeBox({ value, note, copy, copyLabel, copiedLabel, onDone }: {
  value: string; note: string; copy: string; copyLabel: string; copiedLabel: string; onDone: () => void;
}) {
  const t = useT();
  const [copied, setCopied] = useState(false);
  return (
    <div className="p-3 rounded-[12px] bg-[color:var(--color-surface-2)] space-y-2">
      <p className="text-center text-[20px] font-extrabold tracking-[0.1em] tabular-nums break-all text-[color:var(--color-text-1)] select-all">{value}</p>
      <p className="text-center text-[11px] text-[color:var(--color-text-3)]">{note}</p>
      <div className="flex flex-wrap justify-center gap-2">
        {navigator.clipboard && (
          <button type="button" className="btn-secondary px-3 py-1 text-[12px]"
            onClick={() => navigator.clipboard.writeText(copy).then(() => setCopied(true), () => {})}>
            {copied ? copiedLabel : copyLabel}
          </button>
        )}
        <button type="button" className="btn-secondary px-3 py-1 text-[12px]" onClick={onDone}>{t('Done')}</button>
      </div>
    </div>
  );
}

function Row({ title, sub, action, onAction, busy, danger = false }: {
  title: React.ReactNode; sub: string; action: string | null; onAction: () => void; busy: boolean; danger?: boolean;
}) {
  return (
    <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1 pl-3 border-l-2 border-[color:var(--color-line)]">
      <span className="min-w-0 flex-[1_1_12rem]">
        <span className="block text-[13px] text-[color:var(--color-text-1)]">{title}</span>
        <span className="block text-[11px] text-[color:var(--color-text-3)]">{sub}</span>
      </span>
      {action && (
        <button type="button" disabled={busy} onClick={onAction}
          className={`shrink-0 btn-secondary px-3 py-1 text-[12px] ${danger ? 'text-[color:var(--color-danger)]' : ''}`}>
          {action}
        </button>
      )}
    </div>
  );
}

function Kind({ kind }: { kind: 'apk' | 'pwa' }) {
  return (
    <span className="ml-1.5 px-1.5 py-px rounded-[6px] text-[10px] font-bold tracking-wide bg-[color:var(--color-surface-2)] text-[color:var(--color-text-2)]">
      {KIND_LABEL[kind]}
    </span>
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
