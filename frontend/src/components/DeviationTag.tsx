// Compact status tag rendered next to "X alerts on line Y" in the
// line-detail AlertsBar. Reflects the backend's combined deviation
// verdict — see the DeviationStatus type for the value space.
//
// Two confidence levels per direction:
//   - "Confirmed …"  — geometry comparator agrees with the alert
//                      classifier OR has verified independently
//   - "Likely …"     — alert classifier only; geometry hasn't weighed
//                      in yet (or is stale). Hedged wording.
// `unknown` renders nothing — better silence than a guess.

import type { DeviationStatus } from '../types';
import { useT } from '../lib/i18n';

type Props = {
  status: DeviationStatus;
  className?: string;
};

type Visual = {
  text: string;
  bg: string;
  color: string;
  border: string;
};

const VISUAL: Record<DeviationStatus, Visual | null> = {
  confirmed_deviated: {
    text: 'Confirmed deviated',
    bg: 'rgb(239 107 90 / 0.16)',
    color: 'var(--color-danger)',
    border: 'rgb(239 107 90 / 0.40)',
  },
  likely_deviated: {
    text: 'Likely deviated',
    bg: 'rgb(244 180 58 / 0.16)',
    color: 'var(--color-gold)',
    border: 'rgb(244 180 58 / 0.35)',
  },
  confirmed_normal: {
    text: 'Confirmed back to normal',
    bg: 'rgb(74 222 128 / 0.14)',
    color: 'var(--color-ok)',
    border: 'rgb(74 222 128 / 0.32)',
  },
  likely_normal: {
    text: 'Likely back to normal',
    bg: 'rgb(74 222 128 / 0.10)',
    color: 'var(--color-ok)',
    border: 'rgb(74 222 128 / 0.22)',
  },
  unknown: null,
};

export function DeviationTag({ status, className }: Props) {
  const t = useT();
  const v = VISUAL[status];
  if (!v) return null;
  return (
    <span
      className={`
        inline-flex items-center h-6 px-2
        rounded-md text-[11px] font-semibold
        border
        ${className ?? ''}
      `}
      style={{ background: v.bg, color: v.color, borderColor: v.border }}
    >
      {t(v.text)}
    </span>
  );
}
