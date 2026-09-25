import { useId } from 'react';
import type { AcStatus } from '../types';
import type { Translate } from '../lib/i18n';

// A vehicle's air conditioning, drawn the same wherever it shows: a blue
// snowflake where the vehicle has AC, a red snowflake struck through
// where it has none (or it's reported broken), a grey one where there's
// no data about it.

export type AcTone = 'on' | 'off' | 'unknown';

export function acTone(ac: AcStatus | undefined): AcTone {
  switch (ac) {
    case 'equipped':
    case 'reported_functional':
      return 'on';
    case 'not_equipped':
    case 'reported_broken':
      return 'off';
    default:
      return 'unknown';
  }
}

export const AC_TONE_COLOR: Record<AcTone, string> = {
  on: 'var(--color-ac)',
  off: 'var(--color-danger)',
  unknown: 'var(--color-text-3)',
};

// The short label on the arrivals cards.
function acLabel(ac: AcStatus | undefined): string {
  switch (ac) {
    case 'equipped':            return 'AC';
    case 'reported_functional': return 'AC confirmed';
    case 'reported_broken':     return 'AC broken';
    case 'not_equipped':        return 'No AC';
    default:                    return 'Unknown';
  }
}

export function AcIcon({ tone, size = 13 }: { tone: AcTone; size?: number }) {
  // Mask ids must be unique per icon; useId's colons don't belong in url().
  const mask = `ac-slash-${useId().replace(/:/g, '')}`;
  const struck = tone === 'off';
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" aria-hidden className="shrink-0" style={{ color: AC_TONE_COLOR[tone] }}>
      {struck && (
        // A gap either side of the strike so it reads as a cross-out.
        <mask id={mask}>
          <rect width="24" height="24" fill="white" />
          <path d="M3.5 3.5l17 17" stroke="black" strokeWidth="6.5" strokeLinecap="round" />
        </mask>
      )}
      <g
        stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round"
        mask={struck ? `url(#${mask})` : undefined}
      >
        <path d="M12 21V3M4.21 16.5l15.58-9M4.21 7.5l15.58 9" />
        <path d="M14.3 3.9 12 5.8 9.7 3.9M20.16 9.94l-2.79-1.04.49-2.94M17.86 18.04l-.49-2.94 2.79-1.04M9.7 20.1l2.3-1.9 2.3 1.9M3.84 14.06l2.79 1.04-.49 2.94M6.14 5.96l.49 2.94-2.79 1.04" />
      </g>
      {struck && <path d="M3.5 3.5l17 17" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" />}
    </svg>
  );
}

// Icon and label together, for the arrivals cards.
export function AcBadge({ ac, t, size = 13 }: { ac: AcStatus | undefined; t: Translate; size?: number }) {
  const tone = acTone(ac);
  return (
    <span
      className={`inline-flex items-center gap-1 ${tone === 'unknown' ? 'font-medium' : 'font-semibold'}`}
      style={{ color: AC_TONE_COLOR[tone] }}
      title={tone === 'unknown' ? t('No AC data for this vehicle') : undefined}
    >
      <AcIcon tone={tone} size={size} /> {t(acLabel(ac))}
    </span>
  );
}
