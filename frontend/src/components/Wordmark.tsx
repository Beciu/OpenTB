import { useSettings } from '../store';
import { logoUrl } from '../lib/brand';

type Props = {
  size?: 'sm' | 'md' | 'lg';
};

const SIZES = {
  sm: { text: 'text-[15px]', logo: 'w-5 h-5' },
  md: { text: 'text-[17px]', logo: 'w-6 h-6' },
  lg: { text: 'text-[22px]', logo: 'w-8 h-8' },
};

// The logo mark (colour scheme picked in Settings) doubles as the "O"
// of OpenTB, followed by "pen TB", the same reading as the home-screen
// icon, where a pin stands in for the O.
export function Wordmark({ size = 'md' }: Props) {
  const logoStyle = useSettings((s) => s.logoStyle);
  return (
    <span className="inline-flex items-center gap-1 select-none" aria-label="OpenTB">
      <img src={logoUrl(logoStyle)} alt="" aria-hidden="true" className={`${SIZES[size].logo} rounded-[5px] shrink-0`} />
      <span className={`inline-flex items-baseline gap-[0.3em] font-bold tracking-tight ${SIZES[size].text}`}>
        <span className="text-[color:var(--color-primary)]">pen</span>
        <span className="text-[color:var(--color-text-1)]">TB</span>
      </span>
    </span>
  );
}
