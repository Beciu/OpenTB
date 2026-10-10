type Props = {
  title: string;
  subtitle?: string;
  trailing?: React.ReactNode;
  // Above the title: a settings page's way back.
  leading?: React.ReactNode;
};

export function PageHeader({ title, subtitle, trailing, leading }: Props) {
  return (
    <header
      className="
        sticky top-0 z-20
        bg-[color:var(--color-canvas)]
        border-b border-[color:var(--color-line-soft)]
        pt-[max(env(safe-area-inset-top),0.5rem)]
      "
    >
      <div className="px-4 py-3 desktop:py-2 flex items-end justify-between gap-3">
        <div className="min-w-0">
          {leading && <div>{leading}</div>}
          <h1 className="text-[22px] desktop:text-[17px] font-bold tracking-tight leading-tight text-[color:var(--color-text-1)]">
            {title}
          </h1>
          {subtitle && (
            <p className="mt-0.5 text-[13px] desktop:text-[12px] text-[color:var(--color-text-2)] truncate">
              {subtitle}
            </p>
          )}
        </div>
        {trailing && <div className="shrink-0 flex items-center gap-2">{trailing}</div>}
      </div>
    </header>
  );
}
