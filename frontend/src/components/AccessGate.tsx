import { useEffect, useState } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import { HttpError, postDeviceName, redeemUserInvite } from '../api';
import { checkAccess, pendingUserInvite, useAccess } from '../lib/access';
import { useT } from '../lib/i18n';
import { useSettings } from '../store';
import { validDeviceName } from './DeviceNameDialog';

// The screen in front of everything when this device may not use the
// server (lib/access): a new device types the user invite an admin gave
// it (or opened their link) and its name; a device an admin asked for a
// new name reads their message and types one. Nothing else works until
// then. The admins page stays reachable, for an admin to sign in.

const clean = (s: string) => s.trim().replace(/\s+/g, ' ');
const field = `
  w-full bg-[color:var(--color-canvas-2)]
  border border-[color:var(--color-line)] focus:border-[color:var(--color-primary)]
  outline-none rounded-[12px] py-2.5 px-4
  text-[15px] text-[color:var(--color-text-1)] placeholder:text-[color:var(--color-text-3)]
`;

export function AccessGate() {
  const access = useAccess((s) => s.access);
  const { pathname } = useLocation();
  // An admin who signed in from the Admins page is let in: ask again on
  // the way out of it.
  const onAdmins = pathname.startsWith('/settings/admins');
  useEffect(() => { if (!onAdmins && useAccess.getState().access === 'invite') void checkAccess(); }, [onAdmins]);
  if (access === 'invite' && pathname.startsWith('/settings/admins')) return null;
  if (access === 'invite') return <InviteScreen />;
  if (access === 'rename') return <RenameScreen />;
  return null;
}

function Shell({ title, children, onSubmit }: { title: string; children: React.ReactNode; onSubmit: () => void }) {
  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="opentb-access-title"
      className="fixed inset-0 z-[4100] flex items-center justify-center p-4 bg-[color:var(--color-canvas)]"
    >
      <form
        onSubmit={(e) => { e.preventDefault(); onSubmit(); }}
        className="w-full max-w-sm card p-5 space-y-3 shadow-[var(--shadow-pop)]"
      >
        <h2 id="opentb-access-title" className="text-[18px] font-bold text-[color:var(--color-text-1)]">{title}</h2>
        {children}
      </form>
    </div>
  );
}

function NameInput({ value, onChange }: { value: string; onChange: (v: string) => void }) {
  const t = useT();
  return (
    <>
      <input
        value={value}
        onChange={(e) => onChange(e.target.value.replace(/[’‘`]/g, "'").slice(0, 40))}
        placeholder={t('e.g. Andrei’s phone')}
        aria-label={t('Device name')}
        maxLength={40}
        name="opentb-device-label"
        autoComplete="off"
        autoCorrect="off"
        spellCheck={false}
        data-lpignore="true"
        data-1p-ignore="true"
        className={field}
      />
      {value.trim() !== '' && !validDeviceName(value) && (
        <p className="text-[12px] text-[color:var(--color-danger)]">{t('Letters, digits, spaces and . _ \' - only.')}</p>
      )}
    </>
  );
}

// Named here: the server keeps the name with the invite.
function saveName(name: string) {
  useSettings.getState().setDeviceName(name);
  useSettings.setState({ deviceNameConfirmed: true });
}

function InviteScreen() {
  const t = useT();
  const navigate = useNavigate();
  const [code, setCode] = useState(() => pendingUserInvite() ?? '');
  const [name, setName] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const ok = code.replace(/[^A-Za-z0-9]/g, '').length >= 12 && validDeviceName(name);
  const join = async () => {
    if (!ok || busy) return;
    setBusy(true); setError(null);
    try {
      await redeemUserInvite(code, clean(name));
      saveName(clean(name));
      // Everything that failed before loads again.
      window.location.reload();
    } catch (e) {
      const c = e instanceof HttpError ? e.code : null;
      setError(c === 'TOO_MANY_TRIES' ? t('Too many tries. Wait a few minutes, then try again.')
        : c === 'CODE_INVALID' ? t('That code doesn’t work. It may have been used already, or be more than 7 days old.')
        : t('Couldn’t reach the server. Try again.'));
      setBusy(false);
    }
  };
  return (
    <Shell title={t('You need an invite')} onSubmit={() => void join()}>
      <p className="text-[13px] leading-relaxed text-[color:var(--color-text-2)]">
        {t('This OpenTB server is for invited devices. Ask one of its admins for an invite, then type its code here, or open the link they sent you.')}
      </p>
      <input
        value={code}
        onChange={(e) => setCode(e.target.value.toUpperCase().slice(0, 20))}
        placeholder="XXXX-XXXX-XXXX"
        aria-label={t('Invite code')}
        autoComplete="off"
        autoCorrect="off"
        autoCapitalize="characters"
        spellCheck={false}
        className={`${field} tracking-[0.12em] tabular-nums`}
      />
      <p className="text-[13px] leading-relaxed text-[color:var(--color-text-2)]">
        {t('Name this device, so the server can tell it apart. The name stays on this server.')}
      </p>
      <NameInput value={name} onChange={setName} />
      {error && <p role="alert" className="text-[12px] text-[color:var(--color-danger)]">{error}</p>}
      <div className="flex items-center justify-between gap-2 pt-1">
        <button type="button" onClick={() => navigate('/settings/admins')} className="text-[12px] font-semibold text-[color:var(--color-text-2)] underline">
          {t('Admin? Sign in')}
        </button>
        <button type="submit" disabled={!ok || busy} className="btn-primary px-4 py-2 text-[13px]">{t('Join')}</button>
      </div>
    </Shell>
  );
}

function RenameScreen() {
  const t = useT();
  const message = useAccess((s) => s.message);
  const by = useAccess((s) => s.by);
  const old = useSettings((s) => s.deviceName);
  const [name, setName] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const same = clean(name).toLocaleLowerCase() === clean(old).toLocaleLowerCase();
  const ok = validDeviceName(name) && !same;
  const save = async () => {
    if (!ok || busy) return;
    setBusy(true); setError(null);
    try {
      await postDeviceName(clean(name), null);
      saveName(clean(name));
      await checkAccess();
      if (useAccess.getState().access === 'ok') window.location.reload();
      else { setError(t('Couldn’t save the new name. Try again.')); setBusy(false); }
    } catch {
      setError(t('Couldn’t save the new name. Try again.'));
      setBusy(false);
    }
  };
  return (
    <Shell title={t('Give this device a new name')} onSubmit={() => void save()}>
      <p className="text-[13px] leading-relaxed text-[color:var(--color-text-2)]">
        {t('An admin of this server asked for a new name for this device. OpenTB works again once you save one.')}
      </p>
      {message && (
        <div className="space-y-1">
          {by && <p className="text-[12px] font-semibold text-[color:var(--color-text-2)]">{t('{name} wrote:', { name: by })}</p>}
          <blockquote className="p-3 rounded-[12px] bg-[color:var(--color-surface-2)] text-[14px] leading-relaxed text-[color:var(--color-text-1)] whitespace-pre-wrap">
            {message}
          </blockquote>
        </div>
      )}
      {old && <p className="text-[12px] text-[color:var(--color-text-3)]">{t('Its name now: {name}', { name: old })}</p>}
      <NameInput value={name} onChange={setName} />
      {name.trim() !== '' && same && (
        <p className="text-[12px] text-[color:var(--color-danger)]">{t('Pick a name different from the one it has now.')}</p>
      )}
      {error && <p role="alert" className="text-[12px] text-[color:var(--color-danger)]">{error}</p>}
      <div className="flex justify-end pt-1">
        <button type="submit" disabled={!ok || busy} className="btn-primary px-4 py-2 text-[13px]">{t('Save')}</button>
      </div>
    </Shell>
  );
}
