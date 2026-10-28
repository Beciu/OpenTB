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
