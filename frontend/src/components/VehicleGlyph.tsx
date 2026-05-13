// Vehicle pictogram: model image → class generic → inline SVG, in that
// order. Image files live under frontend/public/vehicles/.

import { useState } from 'react';
import type { VehicleClass } from '../types';
import { classImage, modelImage } from './vehicleImages';

type Props = {
  /** Model name from the backend (e.g. "Otokar Kent 12m"). Optional. */
  model?: string | null;
  /** Class — required for the generic fallback. */
  cls?: VehicleClass | null;
  /** Tailwind classes to size the rendering, e.g. `h-9 w-14`. */
  className?: string;
};

export function VehicleGlyph({ model, cls, className }: Props) {
  const [failed, setFailed] = useState(false);
  const url = !failed ? (modelImage(model) ?? classImage(cls)) : null;

  if (url) {
    return (
      <img
        src={url}
        alt=""
        aria-hidden="true"
        className={className}
        onError={() => setFailed(true)}
        style={{ objectFit: 'contain' }}
      />
    );
  }
  return <InlineGlyph cls={cls ?? 'bus'} className={className} />;
}

// Last-resort inline SVG. Same three categories as before; metro/rail
// fall through to the bus-shaped silhouette since those modes always
// have a static asset in practice and we'd rarely hit this path.
function InlineGlyph({ cls, className }: { cls: VehicleClass; className?: string }) {
  const showPantograph = cls === 'tram' || cls === 'trolleybus';
  return (
    <svg
      viewBox="0 0 32 22"
      className={className}
      fill="none"
      aria-hidden="true"
      preserveAspectRatio="xMidYMid meet"
    >
      {showPantograph && (
        <line x1="16" y1="3" x2="16" y2="0" stroke="#1c2027" strokeWidth="1.4" strokeLinecap="round" />
      )}
      <rect x="1.5" y="3" width="29" height="14" rx="3" fill="#E66D4D" stroke="#1c2027" strokeWidth="1.5" />
      <rect x="4"  y="6" width="6" height="4" rx="0.6" fill="#1c2027" />
      <rect x="13" y="6" width="6" height="4" rx="0.6" fill="#1c2027" />
      <rect x="22" y="6" width="6" height="4" rx="0.6" fill="#1c2027" />
      <rect x="3"  y="11" width="2" height="2" fill="#1c2027" opacity="0.6" />
      <circle cx="8"  cy="18" r="2" fill="#1c2027" />
      <circle cx="24" cy="18" r="2" fill="#1c2027" />
    </svg>
  );
}
