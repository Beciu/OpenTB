// Line badge. Becomes a Link when the name resolves to a known route;
// renders as a static span otherwise (same visual, no nav).

import { Link } from 'react-router-dom';
import { useRoutesIndex } from '../store/routesIndex';
import { inkOn } from '../lib/ink';

type Size = 'sm' | 'md';

type Props = {
  /** route_short_name as STB / our backend exposes it. */
  name: string;
  /** Hex colour from the route's branding. Empty / falsy → neutral. */
  color?: string | null;
  size?: Size;
  /** Override navigation: if you already know the route_id, skip the lookup. */
  routeId?: string;
  /** False inside something that is already a link (a whole clickable
   *  row): an <a> inside an <a> is invalid HTML, and the inner one would
   *  swallow the click with a different target. */
  linked?: boolean;
  className?: string;
};

const SIZE_CLASS: Record<Size, string> = {
  sm: 'min-w-[36px] h-7 px-2 text-[12px]',
  md: 'min-w-[44px] h-8 px-2 text-[14px]',
};

export function LineTag({ name, color, size = 'md', routeId, linked = true, className }: Props) {
  const { byName } = useRoutesIndex();
  const target = routeId ?? byName(name)?.route_id ?? null;
  const bg = colorFallback(color);
  // M1's yellow and M5's orange can't carry white text; every other STB
  // line colour can (lib/ink, the rule ArrivalsPanel already used).
  const ink = inkOn(bg);
  const baseClass = `
    inline-flex items-center justify-center
    rounded-md font-bold tracking-tight
    ${SIZE_CLASS[size]}
    ${className ?? ''}
  `;

  if (target && linked) {
    return (
      <Link
        to={`/lines/${encodeURIComponent(target)}`}
        className={`${baseClass} hover:brightness-110 transition`}
        style={{ background: bg, color: ink }}
        // Stop propagation so wrapping panels don't intercept this nav.
        onClick={(e) => e.stopPropagation()}
      >
        {name}
      </Link>
    );
  }
  return (
    <span className={baseClass} style={{ background: bg, color: ink }}>
      {name}
    </span>
  );
}

function colorFallback(c: string | null | undefined): string {
  if (!c) return '#3a4250';
  const s = c.startsWith('#') ? c : `#${c}`;
  if (/^#(0+|f+)$/i.test(s.replace(/^#/, ''))) return '#3a4250';
  return s;
}
