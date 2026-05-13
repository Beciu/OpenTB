type Props = {
  size?: 'sm' | 'md' | 'lg';
};

const SIZES = {
  sm: 'text-[15px]',
  md: 'text-[17px]',
  lg: 'text-[22px]',
};

// Plain wordmark — just the brand name, no decoration. The "a" in NaTB
// gets a subtle italic to give it a sliver of personality without leaning
// on a separate accent shape.
export function Wordmark({ size = 'md' }: Props) {
  return (
    <span
      className={`inline-flex items-baseline font-bold tracking-tight ${SIZES[size]} select-none text-[color:var(--color-text-1)]`}
      aria-label="NaTB"
    >
      <span>N</span>
      <span className="italic font-semibold text-[color:var(--color-primary)]">a</span>
      <span>TB</span>
    </span>
  );
}
