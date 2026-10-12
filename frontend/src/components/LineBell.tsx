import { useState } from 'react';
import { useSettings } from '../store';
import { enablePush } from '../lib/push';
import { useT } from '../lib/i18n';

// The bell in a line tile's corner (Lines tab) and in a line page's
// header (variant 'header'): follows the line for
// notifications, like starring a stop. The line then shows up under
// Settings → Notifications → Each line, with the same choices as a stop.
// Following needs notification permission, so a first tap asks for it;
// with the general setting off, the line is set to "Everything" so the
// bell does what it says.
//
// A split line (M5) is followed as a whole; `alsoIds` are its branches,
// which earlier versions followed one by one: those count as following
// it, and turning the bell off drops them too.
export function LineBell({ routeId, name, onBlocked, variant = 'tile', alsoIds = [] }: {
  routeId: string;
  name: string;
  alsoIds?: string[];
  onBlocked: (message: string) => void;
  variant?: 'tile' | 'header';
}) {
  const t = useT();
  const followed = useSettings((s) => [routeId, ...alsoIds].some((id) => id in s.notifyLines));
  const [busy, setBusy] = useState(false);

  const toggle = async () => {
    const st = useSettings.getState();
    if (followed) { for (const id of [routeId, ...alsoIds]) if (id in st.notifyLines) st.unfollowLine(id); return; }
    setBusy(true);
    const res = await enablePush();
    setBusy(false);
    if (res === 'ok') {
      st.setLineNotify(routeId, st.notifyMode === 'off' ? { mode: 'all' } : {});
      return;
    }
    onBlocked(res === 'denied' ? t('Notifications are blocked for OpenTB. Allow them in your browser or phone settings.')
      : res === 'unsupported' ? t('This browser cannot show notifications.')
      : t('Could not turn notifications on. Try again in a moment.'));
  };

  return (
    <button
      type="button"
      onClick={toggle}
      disabled={busy}
      aria-pressed={followed}
      aria-label={followed ? t('Stop notifications for line {line}', { line: name }) : t('Notify me about line {line}', { line: name })}
      title={followed ? t('Stop notifications for line {line}', { line: name }) : t('Notify me about line {line}', { line: name })}
      className={`grid place-items-center rounded-full transition-colors disabled:opacity-50 ${
        variant === 'header'
          ? 'w-9 h-9 bg-[color:var(--color-surface)] hover:bg-[color:var(--color-surface-2)] border border-[color:var(--color-line)]'
          : 'absolute top-[7px] right-[2px] w-[18px] h-[18px]'
      } ${
        followed
          ? 'text-[color:var(--color-primary)]'
          : variant === 'header'
            ? 'text-[color:var(--color-text-2)] hover:text-[color:var(--color-text-1)]'
            : 'text-[color:var(--color-text-3)] hover:text-[color:var(--color-text-1)]'
      }`}
    >
      <svg width={variant === 'header' ? 16 : 11} height={variant === 'header' ? 16 : 11} viewBox="0 0 24 24" fill={followed ? 'currentColor' : 'none'} stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
        <path d="M6 8a6 6 0 1 1 12 0c0 7 3 9 3 9H3s3-2 3-9" />
        <path d="M10.3 21a1.94 1.94 0 0 0 3.4 0" />
      </svg>
    </button>
  );
}
