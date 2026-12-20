import { useEffect, useRef, useState } from 'react';
import { postDeviceName } from '../api';
import { useSettings } from '../store';
import { useBackCloses } from '../lib/backCloses';
import { forgetPreviousDeviceId, previousDeviceId } from '../lib/deviceId';
import { useT } from '../lib/i18n';
import { useAccess } from '../lib/access';

// Every device using OpenTB has a name ("Andrei's phone"). The server
// keeps it in a file of its own (backend services/devices), never in
// the shared data: it labels the device's AC reports, its feedback and
// its calls in the server owner's info.stb log. The first time the app
// opens it asks for one under a "mandatory for testing" banner, in an
// empty box with nothing suggested or autofilled, so it has to be typed;
// until then the app waits.

// What the server accepts: letters, digits, spaces and . _ ' -, up to 40.
const NAME_RE = /^[\p{L}\p{N} ._'-]{1,40}$/u;
export const validDeviceName = (name: string) => NAME_RE.test(name.trim().replace(/\s+/g, ' '));

// The name is sent to the server when the app starts and whenever it
// changes, once it has been confirmed.
export function startDeviceNameSync(): void {
  let sent = '';
  let timer: ReturnType<typeof setTimeout> | undefined;
  const send = (raw: string) => {
    const name = raw.trim().replace(/\s+/g, ' ');
    if (name === sent || !validDeviceName(name)) return;
    clearTimeout(timer);
    timer = setTimeout(() => {
      postDeviceName(name, previousDeviceId()).then(() => { sent = name; forgetPreviousDeviceId(); }).catch(() => undefined);
    }, 800);
  };
  // Only once confirmed: until then it is only a suggestion.
  const check = (s: { deviceName: string; deviceNameConfirmed: boolean }) => { if (s.deviceNameConfirmed) send(s.deviceName); };
  check(useSettings.getState());
  useSettings.subscribe(check);
}

// A name to offer when the device has none: the phone's own name in the
// Android app (lib/androidApp fills it in), otherwise what the browser
// says it runs on, e.g. "Android phone (Chrome)".
export function suggestedDeviceName(): string {
  const ua = navigator.userAgent;
  const os = /iPhone/.test(ua) ? 'iPhone'
    : /iPad/.test(ua) || (/Macintosh/.test(ua) && navigator.maxTouchPoints > 1) ? 'iPad'
    : /Android/.test(ua) ? (/Mobile/.test(ua) ? 'Android phone' : 'Android tablet')
    : /Windows/.test(ua) ? 'Windows PC'
    : /Macintosh/.test(ua) ? 'Mac'
    : /Linux/.test(ua) ? 'Linux PC' : 'Device';
  const browser = /Edg\//.test(ua) ? 'Edge' : /OPR\//.test(ua) ? 'Opera' : /Firefox\//.test(ua) ? 'Firefox'
    : /Chrome\//.test(ua) ? 'Chrome' : /Safari\//.test(ua) ? 'Safari' : '';
  return browser ? `${os} ${browser}` : os;
}

/**
 * Until this device's name has been confirmed, asks: the name it has (or
 * one suggested), to keep or change, then save. It can't be skipped.
 */
export function DeviceNameGate() {
  const name = useSettings((s) => s.deviceName);
  const confirmed = useSettings((s) => s.deviceNameConfirmed);
  // A device not let in yet names itself with its invite (AccessGate).
  const access = useAccess((s) => s.access);
  if (access !== 'ok' || (confirmed && validDeviceName(name))) return null;
  return <DeviceNameDialog required />;
}

/** The dialog that sets this device's name; `onClose` makes it skippable. */
export function DeviceNameDialog({ required = false, onClose }: { required?: boolean; onClose?: () => void }) {
  const t = useT();
  // The first time (required) the box starts empty, nothing suggested or
  // filled in, so a name has to be typed rather than OK pressed (the
  // user's rule); changing it later starts from the current name.
  const [value, setValue] = useState(() => (required ? '' : useSettings.getState().deviceName.trim() || suggestedDeviceName()));
  const input = useRef<HTMLInputElement>(null);
  useBackCloses(!required, () => onClose?.(), true);
  useEffect(() => { input.current?.focus(); }, []);
  const ok = validDeviceName(value);
  const save = () => {
    if (!ok) return;
    useSettings.getState().setDeviceName(value.trim().replace(/\s+/g, ' '));
    useSettings.setState({ deviceNameConfirmed: true });
    onClose?.();
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="opentb-device-name-title"
      className="fixed inset-0 z-[4000] flex items-center justify-center p-4 bg-black/55"
      onClick={(e) => { if (!required && e.target === e.currentTarget) onClose?.(); }}
    >
      <form
        onSubmit={(e) => { e.preventDefault(); save(); }}
        className="w-full max-w-sm card p-5 space-y-3 shadow-[var(--shadow-pop)]"
      >
        <p
          role="note"
          className="-mx-5 -mt-5 mb-1 px-4 py-3 rounded-t-[inherit] text-center text-[17px] font-extrabold uppercase leading-tight tracking-wide text-[#1c2027] bg-[#F4B43A]"
        >
          {t('MANDATORY FOR TESTING PURPOSES')}
        </p>
        <h2 id="opentb-device-name-title" className="text-[18px] font-bold text-[color:var(--color-text-1)]">
          {required ? t('Name this device') : t('This device’s name')}
        </h2>
        <p className="text-[13px] leading-relaxed text-[color:var(--color-text-2)]">
          {t('Every device using OpenTB has a name, so the server can tell devices apart (in AC reports, for example). It stays on this server and is never shared.')}
          {required && ` ${t('Type a name for this device, then save.')}`}
        </p>
        <input
          ref={input}
          value={value}
          onChange={(e) => setValue(e.target.value.replace(/[’‘`]/g, "'").slice(0, 40))}
          placeholder={t('e.g. Andrei’s phone')}
          aria-label={t('Device name')}
          maxLength={40}
          // No browser autofill, saved entries, password-manager fill or
          // keyboard suggestions: the name is typed by hand.
          name="opentb-device-label"
          autoComplete="off"
          autoCorrect="off"
          autoCapitalize="sentences"
          spellCheck={false}
          data-lpignore="true"
          data-1p-ignore="true"
          data-form-type="other"
          enterKeyHint="done"
          className="
            w-full bg-[color:var(--color-canvas-2)]
            border border-[color:var(--color-line)] focus:border-[color:var(--color-primary)]
            outline-none rounded-[12px] py-2.5 px-4
            text-[15px] text-[color:var(--color-text-1)] placeholder:text-[color:var(--color-text-3)]
          "
        />
        {value.trim() !== '' && !ok && (
          <p className="text-[12px] text-[color:var(--color-danger)]">
            {t('Letters, digits, spaces and . _ \' - only.')}
          </p>
        )}
        <div className="flex justify-end gap-2 pt-1">
          {!required && (
            <button type="button" onClick={onClose} className="btn-secondary px-4 py-2 text-[13px]">
              {t('Cancel')}
            </button>
          )}
          <button type="submit" disabled={!ok} className="btn-primary px-4 py-2 text-[13px]">
            {t('Save')}
          </button>
        </div>
      </form>
    </div>
  );
}
