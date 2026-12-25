import { NavLink, Outlet } from 'react-router-dom';
import { useT } from '../lib/i18n';
import { DeviceNameGate } from './DeviceNameDialog';
import { WhatsNew } from './WhatsNew';
import { ApkUpdateBar } from './ApkUpdateBar';
import { MotionRating } from './MotionRating';
import { DeviceMessageShow } from './DeviceMessages';
import { PageLoad } from './PageLoad';
import { SimpleHome } from './SimpleHome';
import { HEAT_PATH } from './AcBadge';
import { useSettings } from '../store';
import { useClimate } from '../lib/climate';
import { Snowfall } from './Snowfall';
import { AccessGate } from './AccessGate';

type TabDef = {
  to: string;
  label: string;
  Icon: (props: { active: boolean }) => React.ReactElement;
};

const tabs: TabDef[] = [
  { to: '/',         label: 'Map',      Icon: MapIcon },
  { to: '/lines',    label: 'Lines',    Icon: LinesIcon },
  { to: '/alerts',   label: 'Alerts',   Icon: AlertsIcon },
  { to: '/report', label: 'AC',      Icon: AcIcon },
  { to: '/settings', label: 'Settings', Icon: SettingsIcon },
];

export function Layout() {
  const t = useT();
  // The AC tab is the heating tab while it's cold (lib/climate).
  const heat = useClimate() === 'heat';
  const simpleMode = useSettings((s) => s.simpleMode);
  if (simpleMode) {
    return (
      <div className="flex flex-col h-full w-full bg-[color:var(--color-canvas)]">
        <div className="flex-1 min-h-0">
          <SimpleHome />
        </div>
        <ApkUpdateBar />
        <DeviceNameGate />
        <DeviceMessageShow />
        <AccessGate />
        <MotionRating />
        <Snowfall />
      </div>
    );
  }
  return (
    <div className="flex flex-col h-full w-full bg-[color:var(--color-canvas)]">
      <main className="flex-1 min-h-0 relative">
        <PageLoad>
          <Outlet />
        </PageLoad>
      </main>
      {/* A device with no name yet is asked for one first. */}
      <DeviceNameGate />
      {/* Once after an update: what changed. */}
      <WhatsNew />
      {/* Once, after a while: a score for the new vehicle movement. */}
      <MotionRating />
      {/* A message an admin sent this device (a GIF too), on opening. */}
      <DeviceMessageShow />
      {/* Not let in yet (needs an invite), or asked for a new name. */}
      <AccessGate />
      {/* Winter: light snow, and a snow globe when the phone is shaken. */}
      <Snowfall />
      {/* The Android app: a newer APK to install. */}
      <ApkUpdateBar />
      <nav
        aria-label={t('Primary navigation')}
        className="
          shrink-0 z-30
          bg-[color:var(--color-canvas-2)]
          border-t border-[color:var(--color-line)]
          pb-[env(safe-area-inset-bottom)]
        "
      >
        <ul className="grid grid-cols-5 max-w-3xl mx-auto px-2 py-1.5 desktop:py-1 gap-1">
          {tabs.map((tab) => (
            <li key={tab.to}>
              <NavLink
                to={tab.to}
                end={tab.to === '/'}
                className={({ isActive }) => `
                  flex md:flex-row flex-col items-center justify-center
                  gap-1 desktop:gap-2
                  py-2 desktop:py-1.5 desktop:px-3 rounded-[10px]
                  transition-colors
                  ${isActive
                    ? 'bg-[color:var(--color-primary-soft)] text-[color:var(--color-primary-text)]'
                    : 'text-[color:var(--color-text-2)] hover:text-[color:var(--color-text-1)] hover:bg-[color:var(--color-surface)]'}
                `}
              >
                {({ isActive }) => (
                  <>
                    <tab.Icon active={isActive} />
                    <span className={`text-[11px] desktop:text-[12px] font-semibold whitespace-nowrap ${isActive ? '' : 'opacity-90'}`}>
                      {t(heat && tab.to === '/report' ? 'Heating' : tab.label)}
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

function AcIcon({ active }: IconProps) {
  // Snowflake — the usual air-conditioning pictogram, for the AC reports
  // tab. Three spokes through the centre with a chevron near each tip,
  // symmetric around (12, 12) like the other tab icons; heavier stroke
  // when active, as there's no fill to switch on.
  // While it's cold: heat waves, the heating pictogram (AcBadge's).
  const c = iconColor(active);
  const heat = useClimate() === 'heat';
  return (
    <svg width="22" height="22" viewBox="0 0 24 24" fill="none" aria-hidden>
      <g stroke={c} strokeWidth={active ? 2.2 : 1.8} strokeLinecap="round" strokeLinejoin="round">
        {heat ? <path d={HEAT_PATH} /> : (
          <>
            <path d="M12 21V3M4.21 16.5l15.58-9M4.21 7.5l15.58 9" />
            <path d="M14.3 3.9 12 5.8 9.7 3.9M20.16 9.94l-2.79-1.04.49-2.94M17.86 18.04l-.49-2.94 2.79-1.04M9.7 20.1l2.3-1.9 2.3 1.9M3.84 14.06l2.79 1.04-.49 2.94M6.14 5.96l.49 2.94-2.79 1.04" />
          </>
        )}
      </g>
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
