import { useId } from 'react';
import type { AcStatus } from '../types';
import type { Translate } from '../lib/i18n';
import { useClimate, type ClimateKind } from '../lib/climate';

// A vehicle's air conditioning, drawn the same wherever it shows: a blue
// snowflake where the vehicle has AC, a red snowflake struck through
// where it has none (or it's reported broken), a grey one where there's
// no data about it.
// While it's cold (lib/climate: 'heat') the same states are about heating
// and the snowflake becomes heat waves: orange, red and struck through, grey.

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

export const toneColor = (tone: AcTone, kind: ClimateKind): string =>
  tone === 'on' && kind === 'heat' ? 'var(--color-heat)' : AC_TONE_COLOR[tone];

// The short label on the arrivals cards.
function acLabel(ac: AcStatus | undefined, t: Translate): string {
  switch (ac) {
    case 'equipped':            return t('AC');
    case 'reported_functional': return t('AC confirmed');
    case 'reported_broken':     return t('AC broken');
    case 'not_equipped':        return t('No AC');
    default:                    return t('Unknown');
  }
}

function heatLabel(ac: AcStatus | undefined, t: Translate): string {
  switch (ac) {
    case 'equipped':            return t('Heating');
    case 'reported_functional': return t('Heating confirmed');
    case 'reported_broken':     return t('Heating broken');
    case 'not_equipped':        return t('No heating');
    default:                    return t('Unknown');
  }
}

// Heat waves: three wavy lines rising, the usual heating pictogram.
export const HEAT_PATH = 'M6 21c-2-2-2-4 0-6s2-4 0-6-2-4 0-6M12 21c-2-2-2-4 0-6s2-4 0-6-2-4 0-6M18 21c-2-2-2-4 0-6s2-4 0-6-2-4 0-6';

export function AcIcon({ tone, size = 13, kind }: { tone: AcTone; size?: number; kind?: ClimateKind }) {
  const season = useClimate();
  const heat = (kind ?? season) === 'heat';
  // Mask ids must be unique per icon; useId's colons don't belong in url().
  const mask = `ac-slash-${useId().replace(/:/g, '')}`;
  const struck = tone === 'off';
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" aria-hidden className="shrink-0" style={{ color: toneColor(tone, heat ? 'heat' : 'ac') }}>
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
        {heat ? <path d={HEAT_PATH} /> : (
          <>
            <path d="M12 21V3M4.21 16.5l15.58-9M4.21 7.5l15.58 9" />
            <path d="M14.3 3.9 12 5.8 9.7 3.9M20.16 9.94l-2.79-1.04.49-2.94M17.86 18.04l-.49-2.94 2.79-1.04M9.7 20.1l2.3-1.9 2.3 1.9M3.84 14.06l2.79 1.04-.49 2.94M6.14 5.96l.49 2.94-2.79 1.04" />
          </>
        )}
      </g>
      {struck && <path d="M3.5 3.5l17 17" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" />}
    </svg>
  );
}

// Icon and label together, for the arrivals cards.
export function AcBadge({ ac, t, size = 13 }: { ac: AcStatus | undefined; t: Translate; size?: number }) {
  const tone = acTone(ac);
  const kind = useClimate();
  const heat = kind === 'heat';
  return (
    <span
      className={`inline-flex items-center gap-1 ${tone === 'unknown' ? 'font-medium' : 'font-semibold'}`}
      style={{ color: toneColor(tone, kind) }}
      title={tone === 'unknown' ? (heat ? t('No heating data for this vehicle') : t('No AC data for this vehicle')) : undefined}
    >
      <AcIcon tone={tone} size={size} kind={kind} /> {heat ? heatLabel(ac, t) : acLabel(ac, t)}
    </span>
  );
}
