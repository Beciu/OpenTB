import { useState } from 'react';
import { ANDROID_SERVER_SETTINGS, appVersion, checkAppUpdate, installAppUpdate, isAndroidApp, type AppUpdate } from '../lib/androidApp';
import { MAX_ALERT_HOURS, MAX_WEATHER_HOURS, useSettings, type Language, type Theme } from '../store';
import { useWeatherFit } from '../lib/weatherFit';
import type { StopArrivalsSource } from '../types';
import { Link } from 'react-router-dom';
import { PageHeader } from '../components/PageHeader';
import { NotificationSettings } from '../components/NotificationSettings';
import { LOGO_STYLES, homeIconUrl, logoUrl, type LogoStyle } from '../lib/brand';
import { LANGUAGE_OPTIONS, useLang, useT } from '../lib/i18n';

type HorizonOpt = '1800' | '3600' | '7200' | '14400' | '28800';

export function SettingsPage() {
  const t = useT();
  const {
    arrivalsSource, setArrivalsSource,
    vehiclesPerLine, setVehiclesPerLine,
    mapVehiclesPerLine, setMapVehiclesPerLine,
    mapApproach, setMapApproach,
    arrivalsHorizonSec, setArrivalsHorizonSec,
    debugMode, setDebugMode,
    logoStyle, setLogoStyle,
    vehicleGlide, setVehicleGlide,
    clusterAnimation, setClusterAnimation,
    weatherHours, setWeatherHours,
    alertHours, setAlertHours,
    cardAllDetails, setCardAllDetails,
    language, setLanguage,
    theme, setTheme,
  } = useSettings();
  const weatherFit = useWeatherFit((s) => s.fit);
  // The language showing now, whether picked or the device's.
  const shownLang = useLang();

  return (
    <div className="opentb-scroll h-full overflow-y-auto pb-6">
      <PageHeader title={t('Settings')} subtitle={t('Saved on this device')} />

      <div className="max-w-2xl mx-auto px-4 pt-4 space-y-5">
        <Group label={t('Arrivals')}>
          <Row
            title={t('Data source')}
            description={t('Live = real GPS only. Schedule = timetable only. Both = the richest view.')}
          >
            <Segmented<StopArrivalsSource>
              value={arrivalsSource}
              onChange={setArrivalsSource}
              options={[
                { value: 'both', label: t('Both') },
                { value: 'live', label: t('Live') },
                { value: 'schedule', label: t('Schedule') },
              ]}
            />
          </Row>
          <Row
            title={t('Vehicles per line')}
            description={t('How many upcoming arrivals to show under each line at a stop. Live entries fill first.')}
          >
            <Stepper value={vehiclesPerLine} min={1} max={12} onChange={setVehiclesPerLine} />
          </Row>
          <Row
            title={t('Vehicles and routes on the map')}
            description={t('With a stop selected, show its approaching vehicles and the routes they take on the map, and follow them. Off, the map shows only the stop.')}
          >
            <Toggle value={mapApproach} onChange={setMapApproach} />
          </Row>
          {mapApproach && <Row
            title={t('Map vehicles per line')}
            description={t('When a stop is selected, how many live vehicles per line to plot on the map. 0 disables the overlay entirely. Capped by the panel setting above.')}
          >
            <Stepper
              value={mapVehiclesPerLine}
              min={0}
              max={vehiclesPerLine}
              onChange={setMapVehiclesPerLine}
            />
          </Row>}
          <Row
            title={t('Look-ahead window')}
            description={t('How far into the future arrivals can surface, night lines included. A shorter window keeps the panel to what is about to happen.')}
          >
            <Segmented<HorizonOpt>
              value={String(arrivalsHorizonSec) as HorizonOpt}
              onChange={(v) => setArrivalsHorizonSec(parseInt(v, 10))}
              options={[
                { value: '1800',  label: '30m' },
                { value: '3600',  label: '1h' },
                { value: '7200',  label: '2h' },
                { value: '14400', label: '4h' },
                { value: '28800', label: '8h' },
              ]}
            />
          </Row>
          <Row
            title={t('Every vehicle detail')}
            description={t('Where there is room, vehicle cards show every detail, even with no data: Unknown AC, unknown passengers, unknown plate. On small screens, or with this off, they show only what is known.')}
          >
            <Toggle value={cardAllDetails} onChange={setCardAllDetails} />
          </Row>
          <Row
            title={t('Line warnings')}
            description={t('STB warnings on each line in the arrivals tab. A problem shows while it lasts, then for this long once it is solved; other notices for this long after they are posted. 0 turns them off there; the Alerts tab still lists them all.')}
          >
            <Slider
              value={alertHours}
              min={0}
              max={MAX_ALERT_HOURS}
              onChange={setAlertHours}
              label={t('Line warnings')}
              format={(n) => (n === 0 ? t('Off') : t('{n} h', { n }))}
            />
          </Row>
        </Group>

        <Group label={t('Notifications')}>
          <NotificationSettings Row={Row} Toggle={Toggle} />
        </Group>

        <Group label={t('Appearance')}>
          <Row
            title={t('Theme')}
            description={t('Dark is the default. Light swaps the palette and lightens the map. AMOLED drops the same dark palette onto true black, which saves power on OLED phone screens.')}
          >
            <Segmented<Theme>
              value={theme}
              onChange={setTheme}
              options={[
                { value: 'dark', label: t('Dark') },
                { value: 'light', label: t('Light') },
                { value: 'amoled', label: t('AMOLED') },
              ]}
            />
          </Row>
          <Row
            title={t('Language')}
            description={t('Language of the interface.')}
          >
            <LanguageToggle value={shownLang} onChange={setLanguage} label={t('Language')} />
          </Row>
          <Row
            title={t('Use the device language')}
            description={t('Romanian if your phone or browser is set to Romanian, English otherwise. Picking a language above turns this off.')}
          >
            <Toggle value={language === 'system'} onChange={(on) => setLanguage(on ? 'system' : shownLang)} />
          </Row>
          <Row
            title={t('App logo')}
            description={isAndroidApp()
              ? t('Changes the logo in the app and on your home screen. The home-screen icon changes when you leave the app.')
              : t('Changes the logo in the app and the browser tab right away. The home-screen icon uses the logo chosen when you install the app; reinstall to change it.')}
          >
            <select
              value={logoStyle}
              onChange={(e) => setLogoStyle(e.target.value as LogoStyle)}
              aria-label={t('App logo')}
              className="
                min-h-[36px] pl-3 pr-8 rounded-full
                bg-[color:var(--color-canvas-2)] border border-[color:var(--color-line)]
                text-[12px] font-semibold text-[color:var(--color-text-1)]
                focus:outline-none focus:border-[color:var(--color-primary)]
              "
            >
              {LOGO_STYLES.map((o) => (
                <option key={o.value} value={o.value}>{t(o.label)}</option>
              ))}
            </select>
          </Row>
          <div className="flex items-center justify-center gap-6 px-4 py-4">
            <figure className="flex flex-col items-center gap-1.5">
              <img src={logoUrl(logoStyle)} alt={t('In-app logo')} className="w-14 h-14 rounded-[12px]" />
              <figcaption className="text-[11px] text-[color:var(--color-text-3)]">{t('In the app')}</figcaption>
            </figure>
            <figure className="flex flex-col items-center gap-1.5">
              <img src={homeIconUrl(logoStyle)} alt={t('Home-screen icon')} className="w-14 h-14" />
              <figcaption className="text-[11px] text-[color:var(--color-text-3)]">{t('Home screen')}</figcaption>
            </figure>
          </div>
        </Group>

        <Group label={t('Map')}>
          <Row
            title={t('Smooth vehicle movement')}
            description={t('Live vehicles glide to each new position instead of jumping when the data refreshes.')}
          >
            <Toggle value={vehicleGlide} onChange={setVehicleGlide} />
          </Row>
          <Row
            title={t('Animate stop groups')}
            description={t('The green circles fly apart as you zoom in and together as you zoom out. Turn off for the smoothest zooming on slower phones.')}
          >
            <Toggle value={clusterAnimation} onChange={setClusterAnimation} />
          </Row>
          <Row
            title={t('Weather hours')}
            description={t('How many hours ahead the weather on the map shows, starting with the current one. 0 hides it.')}
            note={weatherFit != null && weatherFit < weatherHours
              ? (weatherFit === 0
                ? t('The screen space does not allow any hours here, so the weather is hidden.')
                : t('Only {n} fit on this screen at once: slide the weather on the map to see the rest.', { n: weatherFit }))
              : undefined}
          >
            <Slider
              value={weatherHours}
              min={0}
              max={MAX_WEATHER_HOURS}
              onChange={setWeatherHours}
              label={t('Weather hours')}
              format={(n) => (n === 0 ? t('Off') : t('{n} h', { n }))}
            />
          </Row>
        </Group>

        <Group label={t('Debug')}>
          <Row
            title={t('Show data source overlay')}
            description={t('Floating badge in the corner of the map showing whether the polyline, stops, and vehicles came from info.stb or from a GTFS fallback.')}
          >
            <Toggle value={debugMode} onChange={setDebugMode} />
          </Row>
        </Group>

        {isAndroidApp() && (
          <Group label={t('App updates')}>
            <AppUpdates />
          </Group>
        )}

        <Group label={t('About')}>
          {/* The tour of what OpenTB adds (GuidePage), first in About. */}
          <Link
            to="/guide"
            className="flex items-center gap-3 px-4 py-3 hover:bg-[color:var(--color-surface-2)] transition-colors"
          >
            <img src={`/tour/${shownLang}/approach.webp`} alt="" aria-hidden className="shrink-0 w-[52px] h-[52px] object-cover rounded-[12px] border border-[color:var(--color-line)]" />
            <span className="min-w-0 flex-1">
              <span className="block text-[14px] font-medium text-[color:var(--color-text-1)]">{t('Beyond InfoTB')}</span>
              <span className="mt-0.5 block text-[12px] text-[color:var(--color-text-2)] leading-snug">
                {t('A tour of what only OpenTB does, with pictures')}
              </span>
            </span>
            <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"
              strokeLinecap="round" strokeLinejoin="round" aria-hidden className="shrink-0 text-[color:var(--color-primary)]">
              <path d="M9 5l7 7-7 7" />
            </svg>
          </Link>
          <Row title={t('Version')}>
            <span className="text-[13px] text-[color:var(--color-text-2)]">{__APP_VERSION__}</span>
          </Row>
          {/* Only in the Android app: change the server it connects to. */}
          {isAndroidApp() && (
            <Row
              title={t('Server address')}
              description={t('The home network and internet addresses this app connects to.')}
            >
              <a href={ANDROID_SERVER_SETTINGS} className="btn-secondary px-3 py-1.5 text-[13px]">
                {t('Change')}
              </a>
            </Row>
          )}
          <Row title={t('Map data')}>
            <a
              href="https://www.openstreetmap.org/copyright"
              target="_blank"
              rel="noreferrer"
              className="text-[13px] text-[color:var(--color-primary)] hover:underline"
            >
              © OpenStreetMap
            </a>
          </Row>
          <Row title={t('Weather data')}>
            <a
              href="https://open-meteo.com/"
              target="_blank"
              rel="noreferrer"
              className="text-[13px] text-[color:var(--color-primary)] hover:underline"
            >
              Open-Meteo
            </a>
          </Row>
          <Row title={t('Lineage')}>
            <span className="text-[13px] text-[color:var(--color-text-2)]">{t('Inspired by NexTB')}</span>
          </Row>
          {/* What STB asked for in writing (reply 14310 / 26.05.2026): say
              plainly that this is not their app, credit the pictograms that are
              theirs (public/vehicles/SOURCES.md), and point the API questions at TPBI. */}
          <div className="px-4 py-3 space-y-2">
            <p className="text-[13px] font-medium text-[color:var(--color-text-1)]">
              {t('Independent project')}
            </p>
            <p className="text-[12px] leading-relaxed text-[color:var(--color-text-2)]">
              {t('OpenTB is an independent project. It is not an official STB app and is not affiliated with STB.')}
            </p>
            <p className="text-[12px] leading-relaxed text-[color:var(--color-text-2)]">
              {t('Some of the vehicle pictograms in the app are graphic elements created by STB and taken from STB, one of them repainted. The others were drawn for OpenTB.')}
            </p>
            <p className="text-[12px] leading-relaxed text-[color:var(--color-text-2)]">
              {t('The live data API does not belong to STB. It is developed and run by TPBI (Asociatia de Dezvoltare Intercomunitara Zona Metropolitana Bucuresti) through maps.mo-bi.ro.')}
            </p>
            <p className="text-[11px] text-[color:var(--color-text-3)]">
              {t('Following the written reply from STB, no. 14310 of 26 May 2026.')}
            </p>
          </div>
        </Group>

      </div>
    </div>
  );
}

// Settings > App updates, only in the Android app: a manual check against
// the GitHub releases, then an Update button that has the app download
// and install the new version (android/ Updater) without leaving it.
function AppUpdates() {
  const t = useT();
  const [status, setStatus] = useState<'idle' | 'checking' | 'error' | 'checked' | 'started'>('idle');
  const [info, setInfo] = useState<AppUpdate | null>(null);
  const check = async () => {
    setStatus('checking');
    try { setInfo(await checkAppUpdate()); setStatus('checked'); } catch { setStatus('error'); }
  };
  const note = status === 'checking' ? t('Checking…')
    : status === 'error' ? t('Couldn’t reach GitHub. Check your connection and try again.')
    : status === 'started' ? t('Starting the update. Android will ask you to confirm it.')
    : info ? (info.newer ? t('Version {v} is available.', { v: info.latest }) : t('You have the latest version.'))
    : undefined;
  return (
    <Row
      title={t('App version {v}', { v: appVersion() ?? '?' })}
      description={t('Updates download and install inside the app.')}
      note={note}
    >
      <div className="flex flex-col items-end gap-2">
        {/* Stays after a tap: the first time, Android asks for permission
            to install before anything downloads, then it's tapped again. */}
        {info?.newer && (
          <button
            type="button"
            onClick={() => { installAppUpdate(info.tag); setStatus('started'); }}
            className="btn-primary px-3 py-1.5 text-[13px] whitespace-nowrap"
          >
            {t('Update to {v}', { v: info.latest })}
          </button>
        )}
        <button
          type="button"
          onClick={check}
          disabled={status === 'checking'}
          className="btn-secondary px-3 py-1.5 text-[13px] whitespace-nowrap"
        >
          {t('Check for updates')}
        </button>
      </div>
    </Row>
  );
}

function Group({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <section>
      <h2 className="px-1 mb-2 text-[12px] font-semibold text-[color:var(--color-text-3)]">
        {label}
      </h2>
      <div className="card divide-y divide-[color:var(--color-line-soft)]">
        {children}
      </div>
    </section>
  );
}

function Row({
  title, description, note, children,
}: {
  title: string; description?: string;
  // A caveat about the current value, in gold under the description.
  note?: string;
  children: React.ReactNode;
}) {
  return (
    <div className="flex items-center justify-between gap-4 px-4 py-3 desktop:py-2">
      <div className="min-w-0">
        <p className="text-[14px] desktop:text-[13px] text-[color:var(--color-text-1)]">{title}</p>
        {description && (
          <p className="mt-0.5 text-[12px] desktop:text-[11px] text-[color:var(--color-text-3)]">{description}</p>
        )}
        {note && (
          <p role="status" className="mt-1 text-[12px] desktop:text-[11px] font-medium text-[color:var(--color-gold)]">{note}</p>
        )}
      </div>
      <div className="shrink-0">{children}</div>
    </div>
  );
}

function Slider({
  value, min, max, onChange, label, format,
}: {
  value: number; min: number; max: number; onChange: (n: number) => void;
  label: string; format: (n: number) => string;
}) {
  return (
    <div className="flex items-center gap-3">
      <input
        type="range"
        min={min}
        max={max}
        step={1}
        value={value}
        onChange={(e) => onChange(Number(e.target.value))}
        aria-label={label}
        aria-valuetext={format(value)}
        className="w-28 desktop:w-36 h-8 cursor-pointer accent-[color:var(--color-primary)]"
      />
      <span className="min-w-[36px] text-right text-[14px] font-bold tabular-nums text-[color:var(--color-text-1)]">
        {format(value)}
      </span>
    </div>
  );
}

function Stepper({
  value, min, max, onChange,
}: {
  value: number; min: number; max: number; onChange: (n: number) => void;
}) {
  const t = useT();
  const ariaDecrease = t('Decrease');
  const ariaIncrease = t('Increase');
  return (
    <div className="
      flex items-center gap-1
      bg-[color:var(--color-canvas-2)]
      border border-[color:var(--color-line)]
      rounded-full p-0.5
    ">
      <button
        onClick={() => onChange(value - 1)}
        disabled={value <= min}
        className="
          w-8 h-8 rounded-full
          text-[color:var(--color-text-2)] hover:text-[color:var(--color-text-1)]
          disabled:opacity-40 disabled:cursor-not-allowed
          flex items-center justify-center text-lg font-bold
        "
        aria-label={ariaDecrease}
      >
        −
      </button>
      <span className="min-w-[28px] text-center text-[14px] font-bold tabular-nums text-[color:var(--color-text-1)]">
        {value}
      </span>
      <button
        onClick={() => onChange(value + 1)}
        disabled={value >= max}
        className="
          w-8 h-8 rounded-full
          text-[color:var(--color-text-2)] hover:text-[color:var(--color-text-1)]
          disabled:opacity-40 disabled:cursor-not-allowed
          flex items-center justify-center text-lg font-bold
        "
        aria-label={ariaIncrease}
      >
        +
      </button>
    </div>
  );
}

// English on the left in the turquoise used for retour, Romana on the
// right in STB green; the switch itself wears whichever side is active.
// Both names stay in their own language, so they read the same whichever
// way the switch is thrown.
const LANG_COLOR: Record<Language, string> = {
  en: 'var(--color-info)',
  ro: 'var(--color-primary)',
};

function LanguageToggle({
  value, onChange, label,
}: {
  value: Language; onChange: (l: Language) => void; label: string;
}) {
  const ro = value === 'ro';
  const name = (l: Language) => LANGUAGE_OPTIONS.find((o) => o.value === l)?.label ?? l;
  const side = (l: Language) => `
    text-[12px] font-semibold transition-colors
    ${value === l ? '' : 'text-[color:var(--color-text-3)] hover:text-[color:var(--color-text-2)]'}
  `;
  return (
    <div className="flex items-center gap-2">
      <button
        type="button"
        onClick={() => onChange('en')}
        className={side('en')}
        style={value === 'en' ? { color: LANG_COLOR.en } : undefined}
      >
        {name('en')}
      </button>
      <button
        type="button"
        role="switch"
        aria-checked={ro}
        aria-label={label}
        onClick={() => onChange(ro ? 'en' : 'ro')}
        className="relative inline-flex items-center w-11 h-6 rounded-full transition-colors shrink-0"
        style={{ backgroundColor: LANG_COLOR[value] }}
      >
        <span
          className={`
            absolute top-0.5
            w-5 h-5 rounded-full bg-white shadow
            transition-transform
            ${ro ? 'translate-x-[22px]' : 'translate-x-0.5'}
          `}
        />
      </button>
      <button
        type="button"
        onClick={() => onChange('ro')}
        className={side('ro')}
        style={value === 'ro' ? { color: LANG_COLOR.ro } : undefined}
      >
        {name('ro')}
      </button>
    </div>
  );
}

function Toggle({
  value, onChange,
}: {
  value: boolean; onChange: (v: boolean) => void;
}) {
  return (
    <button
      onClick={() => onChange(!value)}
      role="switch"
      aria-checked={value}
      className={`
        relative inline-flex items-center
        w-11 h-6 rounded-full
        transition-colors
        ${value
          ? 'bg-[color:var(--color-primary)]'
          : 'bg-[color:var(--color-canvas-2)] border border-[color:var(--color-line)]'}
      `}
    >
      <span
        className={`
          absolute top-0.5
          w-5 h-5 rounded-full bg-white shadow
          transition-transform
          ${value ? 'translate-x-[22px]' : 'translate-x-0.5'}
        `}
      />
    </button>
  );
}

function Segmented<T extends string>({
  value, onChange, options,
}: {
  value: T;
  onChange: (v: T) => void;
  options: Array<{ value: T; label: string }>;
}) {
  return (
    <div className="flex bg-[color:var(--color-canvas-2)] border border-[color:var(--color-line)] rounded-full p-0.5">
      {options.map((o) => (
        <button
          key={o.value}
          onClick={() => onChange(o.value)}
          className={`
            px-3 py-1 rounded-full text-[12px] font-semibold
            transition-colors
            ${value === o.value
              ? 'bg-[color:var(--color-primary)] text-[color:var(--color-primary-ink)]'
              : 'text-[color:var(--color-text-2)] hover:text-[color:var(--color-text-1)]'}
          `}
        >
          {o.label}
        </button>
      ))}
    </div>
  );
}
