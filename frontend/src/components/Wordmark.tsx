import { Link } from 'react-router-dom';
import { useT } from '../lib/i18n';
import { useSettings } from '../store';
import { logoUrl } from '../lib/brand';

type Props = {
  size?: 'sm' | 'md' | 'lg';
};

// The logo (its O the size and weight of "TB" at the sm size, centred
// between the top edge and the stop line in public/brand/logo-*.svg) has
// its bottom 15.6/64 of its height below the text's baseline. It is
// taller than the text both ways, so the line is exactly the logo's
// height and the bar centres the logo.
const SIZES = {
  sm: { text: 'text-[15px]', logo: 'w-5 h-5', style: { verticalAlign: '-4.875px' } },
  md: { text: 'text-[17px]', logo: 'w-6 h-6', style: { verticalAlign: '-5.85px' } },
  lg: { text: 'text-[22px]', logo: 'w-8 h-8', style: { verticalAlign: '-7.8px' } },
};

// The logo mark (colour scheme picked in Settings) doubles as the "O"
// of OpenTB, followed by "pen TB", the same reading as the home-screen
// icon, where a pin stands in for the O. "pen" sits right after the
// logo, a pixel off it.
export function Wordmark({ size = 'md' }: Props) {
  const logoStyle = useSettings((s) => s.logoStyle);
  return (
    <span className={`inline-block whitespace-nowrap select-none leading-none font-bold tracking-tight ${SIZES[size].text}`} aria-label="OpenTB">
      <img src={logoUrl(logoStyle)} alt="" aria-hidden="true" className={`${SIZES[size].logo} inline-block rounded-[5px]`}
        style={SIZES[size].style} />
      <span className="ml-px inline-flex items-baseline gap-[0.3em]">
        <span className="text-[color:var(--color-primary)]">pen</span>
        <span className="text-[color:var(--color-text-1)]">TB</span>
      </span>
    </span>
  );
}

// The wordmark over a map: opens the guide to what OpenTB does.
// `className` sets its display (flex, hidden) and place.
export function WordmarkLink({ className }: { className: string }) {
  const t = useT();
  const about = t('A tour of what only OpenTB does, with pictures');
  return (
    <Link
      to="/guide"
      title={about}
      aria-label={`OpenTB: ${about}`}
      className={`${className}
        pointer-events-auto shrink-0 items-center min-h-[40px] pl-3 pr-4
        bg-[color:var(--color-canvas-2)] hover:bg-[color:var(--color-surface-2)] active:bg-[color:var(--color-surface-2)]
        border border-[color:var(--color-line)] rounded-full shadow-[var(--shadow-pop)]
      `}
    >
      <Wordmark size="sm" />
    </Link>
  );
}
