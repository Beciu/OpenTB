import { NavLink, Outlet } from 'react-router-dom';

type TabDef = {
  to: string;
  label: string;
  Icon: (props: { active: boolean }) => React.ReactElement;
};

const tabs: TabDef[] = [
  { to: '/',         label: 'Map',      Icon: MapIcon },
  { to: '/lines',    label: 'Lines',    Icon: LinesIcon },
  { to: '/alerts',   label: 'Alerts',   Icon: AlertsIcon },
  { to: '/faulty',   label: 'Faulty',   Icon: FaultyIcon },
  { to: '/settings', label: 'Settings', Icon: SettingsIcon },
];

export function Layout() {
  return (
    <div className="flex flex-col h-full w-full bg-[color:var(--color-canvas)]">
      <main className="flex-1 min-h-0 relative">
        <Outlet />
      </main>
      <nav
        aria-label="Primary navigation"
        className="
          shrink-0 z-30
          bg-[color:var(--color-canvas-2)]
          border-t border-[color:var(--color-line)]
          pb-[env(safe-area-inset-bottom)]
        "
      >
        <ul className="grid grid-cols-5 max-w-3xl mx-auto px-2 py-1.5 desktop:py-1 gap-1">
          {tabs.map((t) => (
            <li key={t.to}>
              <NavLink
                to={t.to}
                end={t.to === '/'}
                className={({ isActive }) => `
                  flex md:flex-row flex-col items-center justify-center
                  gap-1 desktop:gap-2
                  py-2 desktop:py-1.5 desktop:px-3 rounded-[10px]
                  transition-colors
                  ${isActive
                    ? 'bg-[color:var(--color-primary-soft)] text-[color:var(--color-primary)]'
                    : 'text-[color:var(--color-text-2)] hover:text-[color:var(--color-text-1)] hover:bg-[color:var(--color-surface)]'}
                `}
              >
                {({ isActive }) => (
                  <>
                    <t.Icon active={isActive} />
                    <span className={`text-[11px] desktop:text-[12px] font-semibold whitespace-nowrap ${isActive ? '' : 'opacity-90'}`}>
                      {t.label}
                    </span>
                  </>
                )}
              </NavLink>
            </li>
          ))}
        </ul>
      </nav>
    </div>
  );
}

/* ---------- Custom icons ----------
 * Filled / chunky pictograms drawn for this app. We swap stroke vs fill
 * weight when active for a tactile feel without going full duotone. */

type IconProps = { active: boolean };

function iconColor(active: boolean) {
  return active ? 'var(--color-primary)' : 'currentColor';
}

function MapIcon({ active }: IconProps) {
  return (
    <svg width="22" height="22" viewBox="0 0 24 24" fill="none" aria-hidden>
      <path
        d="M12 21s7-6.2 7-11.2A7 7 0 0 0 5 9.8C5 14.8 12 21 12 21Z"
        fill={active ? iconColor(active) : 'none'}
        stroke={iconColor(active)}
        strokeWidth={active ? 0 : 1.8}
        strokeLinejoin="round"
      />
      <circle cx="12" cy="10" r="2.4" fill={active ? 'var(--color-canvas)' : iconColor(active)} />
    </svg>
  );
}

function LinesIcon({ active }: IconProps) {
  return (
    <svg width="22" height="22" viewBox="0 0 24 24" fill="none" aria-hidden>
      <circle cx="6" cy="6" r="2.5" fill={iconColor(active)} />
      <circle cx="18" cy="18" r="2.5" fill={iconColor(active)} />
      <path
        d="M6 8.5v3a3 3 0 0 0 3 3h6a3 3 0 0 1 3 3"
        stroke={iconColor(active)}
        strokeWidth={active ? 2.4 : 1.8}
        strokeLinecap="round"
        strokeLinejoin="round"
        fill="none"
      />
    </svg>
  );
}

function AlertsIcon({ active }: IconProps) {
  return (
    <svg width="22" height="22" viewBox="0 0 24 24" fill="none" aria-hidden>
      <path
        d="M6 9.2a6 6 0 0 1 12 0v3.5l1.5 2.6a1 1 0 0 1-.86 1.5H5.36a1 1 0 0 1-.86-1.5L6 12.7V9.2Z"
        fill={active ? iconColor(active) : 'none'}
        stroke={iconColor(active)}
        strokeWidth={active ? 0 : 1.8}
        strokeLinejoin="round"
      />
      <path
        d="M10 19a2 2 0 0 0 4 0"
        stroke={active ? 'var(--color-canvas)' : iconColor(active)}
        strokeWidth={1.8}
        strokeLinecap="round"
        fill="none"
      />
    </svg>
  );
}

function FaultyIcon({ active }: IconProps) {
  // A report flag — universal "flag this" pictogram. The pole on the left
  // and a swallow-tail pennant going right keeps the icon clearly
  // asymmetric (no resemblance to four-fold asterisks).
  //
  // Coords intentionally shift the pole and pennant 1 unit right of the
  // most natural drawing position (x=5 → x=6) so the visible bounding
  // box (x=6..18) is centered on the 24-unit viewBox. Without this the
  // icon sat noticeably to the left of the "Faulty" label below it in
  // the mobile bottom nav (every other icon is symmetric around x=12,
  // so the misalignment was only on this one).
  const c = iconColor(active);
  return (
    <svg width="22" height="22" viewBox="0 0 24 24" fill="none" aria-hidden>
      <path
        d="M6 21V4"
        stroke={c}
        strokeWidth={active ? 2.2 : 1.8}
        strokeLinecap="round"
      />
      <path
        d="M6 4 H18 L15 8 L18 12 H6 Z"
        fill={active ? c : 'none'}
        stroke={c}
        strokeWidth={active ? 0 : 1.8}
        strokeLinejoin="round"
      />
    </svg>
  );
}

function SettingsIcon({ active }: IconProps) {
  return (
    <svg width="22" height="22" viewBox="0 0 24 24" fill="none" aria-hidden>
      <circle cx="12" cy="12" r="3" fill={active ? iconColor(active) : 'none'} stroke={iconColor(active)} strokeWidth={1.8} />
      <path
        d="M19.4 15a1.7 1.7 0 0 0 .3 1.8l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.7 1.7 0 0 0-1.8-.3 1.7 1.7 0 0 0-1 1.5V21a2 2 0 1 1-4 0v-.1a1.7 1.7 0 0 0-1-1.5 1.7 1.7 0 0 0-1.8.3l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.7 1.7 0 0 0 .3-1.8 1.7 1.7 0 0 0-1.5-1H3a2 2 0 1 1 0-4h.1a1.7 1.7 0 0 0 1.5-1 1.7 1.7 0 0 0-.3-1.8l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a1.7 1.7 0 0 0 1.8.3 1.7 1.7 0 0 0 1-1.5V3a2 2 0 1 1 4 0v.1a1.7 1.7 0 0 0 1 1.5 1.7 1.7 0 0 0 1.8-.3l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.7 1.7 0 0 0-.3 1.8 1.7 1.7 0 0 0 1.5 1H21a2 2 0 1 1 0 4h-.1a1.7 1.7 0 0 0-1.5 1Z"
        stroke={iconColor(active)} strokeWidth={1.6} fill="none"
      />
    </svg>
  );
}
