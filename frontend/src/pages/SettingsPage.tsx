import { useEffect, useState } from 'react';
import { fetchServerVersion } from '../api';
import { ANDROID_SERVER_SETTINGS, appVersion, canRestartApp, checkAppUpdate, installAppUpdate, isAndroidApp, restartApp, updatesFromServer, type AppUpdate } from '../lib/androidApp';
import { phoneOs } from '../lib/device';
import { MAX_ALERT_HOURS, MAX_WEATHER_HOURS, SELECTED_ONLY_MIN, SELECTED_ONLY_NEVER, useSettings, type LanguagePref, type Theme } from '../store';
import { useWeatherFit } from '../lib/weatherFit';
import type { StopArrivalsSource } from '../types';
import { Link, Navigate, useLocation, useNavigate, useParams } from 'react-router-dom';
import { PageHeader } from '../components/PageHeader';
import { NotificationSettings } from '../components/NotificationSettings';
import { LOGO_STYLES, homeIconUrl, logoUrl, type LogoStyle } from '../lib/brand';
import { LANGUAGE_OPTIONS, useLang, useT } from '../lib/i18n';
import { DeviceNameDialog } from '../components/DeviceNameDialog';
import { ThrottleLog } from '../components/ThrottleLog';
import { ApiStatusPage } from '../components/ApiStatus';
import { FeedbackForm, FeedbackList } from '../components/Feedback';
import { useAdminMe } from '../lib/admin';
import { AdminPeople } from '../components/AdminPeople';
import { AccessAdmin } from '../components/AccessAdmin';
import { DeviceMessageAdmin } from '../components/DeviceMessages';
import { UnknownVehicles } from '../components/UnknownVehicles';
import { MotionRatingsAdmin } from '../components/MotionRatingsAdmin';
import { Changelog } from '../components/WhatsNew';
import { askMotionPermission, motionNeedsPermission } from '../components/Snowfall';
import { snowSeason } from '../lib/snowSeason';
import type { VehicleMotion } from '../lib/vehicleMotion';

type HorizonOpt = '1800' | '3600' | '7200' | '14400' | '28800';

// Settings, laid out like OpenGym's: one screen with a search at the top
// and a row per category; each category opens its own page
// (/settings/<page>, SettingsSection). A search hit opens the page and
// flashes the row it found.
const PAGES = {
  arrivals: { title: 'Arrivals', icon: 'clock', tint: 'var(--color-primary)' },
  notifications: { title: 'Notifications', icon: 'bell', tint: 'var(--color-danger)' },
  map: { title: 'Map', icon: 'map', tint: 'var(--color-info)' },
  appearance: { title: 'Appearance', icon: 'palette', tint: 'var(--color-gold)' },
  // Its name, the server it uses (in the app), the way in for admins.
  device: { title: 'This device', icon: 'phone', tint: 'var(--color-info)' },
  report: { title: 'Bugs and ideas', icon: 'message', tint: 'var(--color-primary)' },
  changelog: { title: 'Changelog', icon: 'list', tint: 'var(--color-text-3)' },
  about: { title: 'About', icon: 'info', tint: 'var(--color-text-3)' },
  // The admins' pages (lib/admin).
  admins: { title: 'Admins', icon: 'shield', tint: 'var(--color-warn)' },
  infostb: { title: 'info.stb limits', icon: 'gauge', tint: 'var(--color-warn)' },
  apis: { title: 'API status', icon: 'pulse', tint: 'var(--color-danger)' },
  feedback: { title: 'Bug reports and feedback', icon: 'inbox', tint: 'var(--color-primary)' },
  messages: { title: 'Message a device', icon: 'send', tint: 'var(--color-info)' },
  vehicles: { title: 'Vehicles with no model', icon: 'bus', tint: 'var(--color-gold)' },
  ratings: { title: 'Vehicle movement ratings', icon: 'star', tint: 'var(--color-primary)' },
} as const;
type PageId = keyof typeof PAGES;
const isPage = (p: string | undefined): p is PageId => !!p && p in PAGES;

// The root, top to bottom, in groups: what OpenTB shows, how it looks
// and which device this is, then talking to us and about OpenTB.
const ROOT_GROUPS: PageId[][] = [['arrivals', 'notifications', 'map'], ['appearance', 'device'], ['report', 'changelog', 'about']];
// Shown after them, to admins only (lib/admin), under a note saying how.
const ADMIN_PAGES: PageId[] = ['admins', 'apis', 'infostb', 'feedback', 'ratings', 'messages', 'vehicles'];

// What the search finds: each row's title (as the page shows it, through
// t()) and extra words people may type, in both languages.
const SEARCH: Array<{ page: PageId; title: string; kw?: string }> = [
  { page: 'arrivals', title: 'Data source', kw: 'live schedule both gps timetable sursa date program' },
  { page: 'arrivals', title: 'Vehicles per line', kw: 'how many upcoming count cate vehicule' },
  { page: 'arrivals', title: 'Look-ahead window', kw: 'horizon hours future night ore noapte' },
  { page: 'arrivals', title: 'Every vehicle detail', kw: 'card unknown ac plate detalii' },
  { page: 'arrivals', title: 'Line warnings', kw: 'alerts stb problems avertizari' },
  { page: 'notifications', title: 'Stops and lines', kw: 'push notify alert notificari' },
  { page: 'notifications', title: 'Route changes', kw: 'diversion deviere' },
  { page: 'notifications', title: 'Each stop', kw: 'favourite favorite statie' },
  { page: 'notifications', title: 'Each line', kw: 'follow bell linie' },
  { page: 'notifications', title: 'Send a test', kw: 'test try' },
  { page: 'map', title: 'Vehicles and routes on the map', kw: 'approach follow trasee harta' },
  { page: 'map', title: 'Map vehicles per line', kw: 'overlay harta' },
  { page: 'map', title: 'Smooth vehicle movement', kw: 'glide route off animation animatie traseu alunecare' },
  { page: 'map', title: 'Animate stop groups', kw: 'clusters circles zoom bule' },
  { page: 'map', title: 'Other stops while one is open', kw: 'hide selected zoom ascunde statii selectata' },
  { page: 'map', title: 'Weather hours', kw: 'weather forecast vremea meteo' },
  { page: 'appearance', title: 'Theme', kw: 'dark light amoled black mode tema intunecat' },
  { page: 'appearance', title: 'Language', kw: 'english romanian romana engleza limba auto automat system phone sistem device' },
  { page: 'appearance', title: 'Snow', kw: 'snow globe shake winter christmas zapada ninsoare ninge glob scutura iarna craciun' },
  { page: 'appearance', title: 'App logo', kw: 'icon home screen logo pictograma' },
  { page: 'admins', title: 'Admins', kw: 'owner link code administrator administratori cod' },
  { page: 'device', title: 'Device name', kw: 'phone name this device nume dispozitiv telefon' },
  { page: 'device', title: 'Server address', kw: 'home internet url adresa' },
  { page: 'report', title: 'Bugs and ideas', kw: 'bug report feedback problem idea suggestion problema sugestie idee' },
  { page: 'changelog', title: 'Changelog', kw: 'what’s new versions history updates noutati versiuni modificari schimbari' },
  { page: 'about', title: 'Beyond InfoTB', kw: 'tour guide ghid' },
  { page: 'about', title: 'Map data', kw: 'openstreetmap osm credits' },
  { page: 'about', title: 'Weather data', kw: 'open-meteo credits' },
  { page: 'about', title: 'Independent project', kw: 'stb tpbi official oficial' },
  { page: 'infostb', title: 'info.stb limits', kw: 'throttle 412 token limit limite blocat admin' },
  { page: 'apis', title: 'API status', kw: 'down outage offline mo-bi info.stb gtfs cazut picat admin' },
  { page: 'feedback', title: 'Bug reports and feedback', kw: 'bug feedback report problema sugestie admin' },
  { page: 'vehicles', title: 'Vehicles with no model', kw: 'fleet number range ranges.csv new vehicle model parc numar interval vehicul nou admin' },
  { page: 'ratings', title: 'Vehicle movement ratings', kw: 'score animation stars opinion nota note animatie miscare parere admin' },
  { page: 'messages', title: 'Message a device', kw: 'send gif picture notification friend mesaj trimite poza notificare prieten admin' },
  { page: 'map', title: 'Show data source overlay', kw: 'debug developer badge info.stb gtfs depanare' },
];

// Folds case and Romanian diacritics, so "statie" finds "Stație".
const fold = (x: string) => x.toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '');

// The search typed on the root, kept while a hit's page is open so Back
// returns to the same results.
let lastQuery = '';

export function SettingsPage() {
  const { page } = useParams();
  if (page === undefined) return <SettingsRoot />;
  if (!isPage(page)) return <Navigate to="/settings" replace />;
  return <SettingsSubpage key={page} page={page} />;
}

function SettingsRoot() {
  const t = useT();
  const navigate = useNavigate();
  const [q, setQ] = useState(lastQuery);
  const set = (v: string) => { lastQuery = v; setQ(v); };
  const { arrivalsSource, theme, deviceName, setSimpleMode } = useSettings();
  const shownLang = useLang();
  const open = (page: PageId, find?: string) => navigate(`/settings/${page}`, { state: { fromRoot: true, find } });
  // The admins' pages.
  const adminMe = useAdminMe();
  const admin = adminMe.admin;
  const listed = (id: PageId) => isPage(id) && (!ADMIN_PAGES.includes(id) || admin);

  const needle = fold(q.trim());
  const hits = needle
    ? SEARCH.filter((h) => listed(h.page)).filter((h) => {
      const hay = fold([h.title, t(h.title), PAGES[h.page].title, t(PAGES[h.page].title), h.kw ?? ''].join(' '));
      return needle.split(/\s+/).every((w) => hay.includes(w));
    })
    : null;
  // Simple mode isn't a page, so it has its own words; while searching its
  // button shows only when they match.
  const simpleHay = fold([t('Simple mode'), 'simple mode big text large font elderly easy mod simplu text mare litere mari usor batrani bunici varstnici'].join(' '));
  const simpleHit = !needle || needle.split(/\s+/).every((w) => simpleHay.includes(w));

  // A word on the current value, on the right of a category's row.
  const preview: Partial<Record<PageId, string>> = {
    arrivals: t(arrivalsSource === 'both' ? 'Both' : arrivalsSource === 'live' ? 'Live' : 'Schedule'),
    appearance: `${t(theme === 'dark' ? 'Dark' : theme === 'light' ? 'Light' : 'AMOLED')} · ${LANGUAGE_OPTIONS.find((o) => o.value === shownLang)?.label ?? shownLang}`,
    device: deviceName.trim(),
    changelog: __APP_VERSION__,
  };

  return (
    <div className="opentb-scroll h-full overflow-y-auto pb-6">
      <PageHeader title={t('Settings')} subtitle={t('Saved on this device')} />
      <div className="max-w-2xl mx-auto px-4 pt-4 space-y-5">
        <label className="
          flex items-center gap-2 px-3 min-h-[44px]
          rounded-[var(--radius-xl)] bg-[color:var(--color-surface)]
          border border-[color:var(--color-line)]
          focus-within:border-[color:var(--color-primary)]
        ">
          <PageIcon name="search" tint="var(--color-text-3)" bare />
          <input
            type="search"
            value={q}
            onChange={(e) => set(e.target.value)}
            placeholder={t('Search settings')}
            aria-label={t('Search settings')}
            enterKeyHint="search"
            autoComplete="off"
            className="flex-1 min-w-0 bg-transparent text-[14px] text-[color:var(--color-text-1)] placeholder:text-[color:var(--color-text-3)] focus:outline-none [&::-webkit-search-cancel-button]:hidden"
          />
          {q && (
            <button type="button" onClick={() => set('')} aria-label={t('Clear')}
              className="shrink-0 text-[12px] font-semibold text-[color:var(--color-text-3)] hover:text-[color:var(--color-text-1)]">
              {t('Clear')}
            </button>
          )}
        </label>

        {simpleHit && (
          <button
            type="button"
            onClick={() => setSimpleMode(true)}
            className="w-full card px-4 py-3 min-h-[64px] flex items-center gap-3 text-left hover:bg-[color:var(--color-surface-2)] transition-colors"
          >
            <span aria-hidden className="shrink-0 w-10 text-center text-[24px] font-bold leading-none text-[color:var(--color-primary)]">Aa</span>
            <span className="min-w-0 flex-1">
              <span className="block text-[17px] font-semibold text-[color:var(--color-text-1)]">{t('Simple mode')}</span>
              <span className="block mt-0.5 text-[13px] leading-snug text-[color:var(--color-text-2)]">
                {t('Big text and only the basics: your stops and when the next bus comes. You can come back at any time.')}
              </span>
            </span>
          </button>
        )}
        {hits ? (
          hits.length ? (
            <Group label={t('{n} results', { n: hits.length })}>
              {hits.map((h) => (
                <NavRow key={h.page + h.title} page={h.page} title={t(h.title)} sub={t(PAGES[h.page].title)}
                  onClick={() => open(h.page, h.title)} />
              ))}
            </Group>
          ) : simpleHit ? null : (
            <p className="px-1 text-[13px] text-[color:var(--color-text-3)]">
              {t('No setting matches “{q}”.', { q: q.trim() })}
            </p>
          )
        ) : (
          ROOT_GROUPS.map((g) => g.filter(listed)).filter((g) => g.length).map((g) => (
            <Group key={g[0]}>
              {g.map((id) => (
                <NavRow key={id} page={id} title={t(PAGES[id].title)} value={preview[id]} onClick={() => open(id)} />
              ))}
            </Group>
          ))
        )}
        {!hits && admin && (
          <Group label={t('Admin')}>
            <p className="px-4 py-2.5 flex items-center gap-2 text-[12px] font-semibold text-[color:var(--color-warn)]">
              <PageIcon name="shield" tint="var(--color-warn)" bare />
              {adminMe.person
                ? t('Admin as {name}', { name: adminMe.person.name })
                : t('This device is on the server’s own network, so it sees the admin pages.')}
            </p>
            {ADMIN_PAGES.map((id) => (
              <NavRow key={id} page={id} title={t(PAGES[id].title)} onClick={() => open(id)} />
            ))}
          </Group>
        )}
        {!hits && <Versions />}
      </div>
    </div>
  );
}

// A row that opens a page: the category's icon, its name, a preview of
// the current value and an arrow.
function NavRow({ page, title, sub, value, onClick }: {
  page: PageId; title: string; sub?: string; value?: string; onClick: () => void;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      className="w-full flex items-center gap-3 px-4 py-2.5 min-h-[52px] desktop:min-h-[44px] desktop:py-2 text-left hover:bg-[color:var(--color-surface-2)] transition-colors"
    >
      <PageIcon name={PAGES[page].icon} tint={PAGES[page].tint} />
      <span className="min-w-0 flex-1">
        <span className="block text-[15px] desktop:text-[14px] text-[color:var(--color-text-1)]">{title}</span>
        {sub && <span className="block mt-0.5 text-[12px] desktop:text-[11px] text-[color:var(--color-text-3)]">{sub}</span>}
      </span>
      {value && <span className="shrink-0 max-w-[45%] truncate text-[14px] desktop:text-[13px] text-[color:var(--color-text-2)]">{value}</span>}
      <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"
        strokeLinecap="round" strokeLinejoin="round" aria-hidden className="shrink-0 text-[color:var(--color-text-3)]">
        <path d="M9 5l7 7-7 7" />
      </svg>
    </button>
  );
}

function SettingsSubpage({ page }: { page: PageId }) {
  const t = useT();
  const navigate = useNavigate();
  const location = useLocation();
  const state = location.state as { fromRoot?: boolean; find?: string } | null;
  // Back returns through the history when the page was opened from the
  // root (so the phone's Back button agrees); otherwise to the root.
  const back = () => (state?.fromRoot ? navigate(-1) : navigate('/settings', { replace: true }));

  // A search hit: scroll its row into view and flash it once. Rows that
  // appear a moment later (after data loads) are waited for briefly.
  const find = state?.find ? t(state.find) : null;
  useEffect(() => {
    if (!find) return;
    let tm: ReturnType<typeof setTimeout> | undefined;
    const sel = `[data-setting="${CSS.escape(find)}"]`;
    const flash = (row: Element) => {
      row.scrollIntoView({ block: 'center' });
      row.classList.add('opentb-flash');
      tm = setTimeout(() => row.classList.remove('opentb-flash'), 1900);
    };
    const row = document.querySelector(sel);
    if (row) { flash(row); return () => clearTimeout(tm); }
    const mo = new MutationObserver(() => {
      const r = document.querySelector(sel);
      if (r) { mo.disconnect(); flash(r); }
    });
    mo.observe(document.body, { childList: true, subtree: true });
    const stop = setTimeout(() => mo.disconnect(), 3000);
    return () => { mo.disconnect(); clearTimeout(stop); clearTimeout(tm); };
  }, [find]);

  return (
    <div className="opentb-scroll h-full overflow-y-auto pb-6">
      <PageHeader
        title={t(PAGES[page].title)}
        leading={
          <button
            type="button"
            onClick={back}
            className="-ml-1 mb-1 -my-2 py-2 pr-2 inline-flex items-center gap-0.5 text-[13px] font-semibold text-[color:var(--color-primary)] hover:underline"
          >
            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2"
              strokeLinecap="round" strokeLinejoin="round" aria-hidden>
              <path d="M15 5l-7 7 7 7" />
            </svg>
            {t('Settings')}
          </button>
        }
      />
      <div className="max-w-2xl mx-auto px-4 pt-4 space-y-5">
        <SettingsSection page={page} />
      </div>
    </div>
  );
}

// The categories' icons, in the stroke style of the app's other icons, on
// a tinted tile (bare: just the glyph).
const ICON_PATHS: Record<string, string> = {
  clock: 'M12 7v5l3 2M21 12a9 9 0 1 1-18 0 9 9 0 0 1 18 0Z',
  bell: 'M6 8a6 6 0 1 1 12 0c0 7 3 9 3 9H3s3-2 3-9M10.3 21a1.94 1.94 0 0 0 3.4 0',
  map: 'M9 4 3 6v14l6-2 6 2 6-2V4l-6 2-6-2ZM9 4v14M15 6v14',
  palette: 'M12 3a9 9 0 0 0 0 18c1 0 1.6-.7 1.6-1.5 0-.4-.2-.8-.4-1.1-.3-.3-.4-.6-.4-1 0-.8.7-1.5 1.5-1.5H16a5 5 0 0 0 5-5c0-4.4-4-7.9-9-7.9ZM7.5 12.5h.01M9.5 8h.01M14.5 8h.01M17 11.5h.01',
  info: 'M12 16v-4M12 8h.01M21 12a9 9 0 1 1-18 0 9 9 0 0 1 18 0Z',
  gauge: 'M12 14l4-5M3.5 18a9 9 0 1 1 17 0M12 14h.01',
  inbox: 'M22 12h-6l-2 3h-4l-2-3H2M5.45 5.11 2 12v6a2 2 0 0 0 2 2h16a2 2 0 0 0 2-2v-6l-3.45-6.89A2 2 0 0 0 16.76 4H7.24a2 2 0 0 0-1.79 1.11Z',
  shield: 'M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10Z',
  bus: 'M8 6v6M15 6v6M2 12h19.6M18 18h3s.5-1.7.8-2.8c.1-.4.2-.8.2-1.2 0-.4-.1-.8-.2-1.2l-1.4-5C20.1 6.8 19.1 6 18 6H4a2 2 0 0 0-2 2v10h3M9 18h5M9 18a2 2 0 1 1-4 0a2 2 0 1 1 4 0M18 18a2 2 0 1 1-4 0a2 2 0 1 1 4 0',
  wrench: 'M14.7 6.3a4 4 0 0 0 5 5L21 13l-8 8-3-3 8-8M14.7 6.3 13 4.6a4 4 0 0 0-5.6 5.6L3 14.6 6.4 18l4.4-4.4',
  list: 'M9 6h11M9 12h11M9 18h11M4.5 6h.01M4.5 12h.01M4.5 18h.01',
  phone: 'M8 2h8a2 2 0 0 1 2 2v16a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2ZM11 18h2',
  message: 'M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2Z',
  search: 'M21 21l-4.3-4.3M17 11a6 6 0 1 1-12 0 6 6 0 0 1 12 0Z',
  send: 'M22 2 11 13M22 2l-7 20-4-9-9-4 20-7Z',
  pulse: 'M3 12h4l3-8 4 16 3-8h4',
  star: 'M12 3l2.8 5.7 6.2.9-4.5 4.4 1.1 6.2L12 17.3l-5.6 2.9 1.1-6.2L3 9.6l6.2-.9Z',
};

function PageIcon({ name, tint, bare = false }: { name: string; tint: string; bare?: boolean }) {
  const glyph = (
    <svg width={bare ? 18 : 17} height={bare ? 18 : 17} viewBox="0 0 24 24" fill="none" stroke={bare ? tint : 'currentColor'}
      strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
      <path d={ICON_PATHS[name]} />
    </svg>
  );
  if (bare) return <span className="shrink-0 flex">{glyph}</span>;
  return (
    <span
      className="shrink-0 w-8 h-8 rounded-[9px] flex items-center justify-center text-white"
      style={{ backgroundColor: tint }}
    >
      {glyph}
    </span>
  );
}

// One settings page (/settings/<page>): the rows of one category.
function SettingsSection({ page }: { page: PageId }) {
  const t = useT();
  // Admins page: invites and keys (AccessAdmin) once signed in.
  const adminMe = useAdminMe();
  const {
    arrivalsSource, setArrivalsSource,
    vehiclesPerLine, setVehiclesPerLine,
    mapVehiclesPerLine, setMapVehiclesPerLine,
    mapApproach, setMapApproach,
    arrivalsHorizonSec, setArrivalsHorizonSec,
    debugMode, setDebugMode,
    logoStyle, setLogoStyle,
    vehicleMotion, setVehicleMotion,
    clusterAnimation, setClusterAnimation,
    selectedOnlyZoom, setSelectedOnlyZoom,
    weatherHours, setWeatherHours,
    alertHours, setAlertHours,
    cardAllDetails, setCardAllDetails,
    language, setLanguage,
    theme, setTheme,
    snow, setSnow,
  } = useSettings();
  // iPhone: whether shaking may make a snow globe (asked from a tap).
  const [motion, setMotion] = useState<'ask' | 'granted' | 'denied'>('ask');
  // Set once the logo is changed here, to offer the app's restart button.
  const [logoChanged, setLogoChanged] = useState(false);
  const weatherFit = useWeatherFit((s) => s.fit);
  // The language showing now, whether picked or the device's.
  const shownLang = useLang();

  return (
    <>
      {page === 'arrivals' && (
        <Group>
          <Row
            title={t('Data source')}
            description={t('Live: GPS positions only. Schedule: the timetable only. Both: live first, then the timetable.')}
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
            description={t('Upcoming arrivals under each line at a stop, live ones first.')}
          >
            <Stepper value={vehiclesPerLine} min={1} max={12} onChange={setVehiclesPerLine} />
          </Row>
          <Row
            title={t('Look-ahead window')}
            description={t('How far ahead arrivals show, night lines included.')}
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
            description={t('Where there is room, vehicle cards list every detail, unknown ones too (AC, passengers, plate). Off, they list only what is known.')}
          >
            <Toggle value={cardAllDetails} onChange={setCardAllDetails} />
          </Row>
          <Row
            title={t('Line warnings')}
            description={t('How long STB’s warnings stay on a line in the arrivals once solved or posted. 0 hides them there; the Alerts tab still lists them all.')}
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
      )}
      {page === 'notifications' && (
        <Group>
          <NotificationSettings Row={Row} Toggle={Toggle} />
        </Group>
      )}
      {page === 'appearance' && (
        <Group>
          <Row
            title={t('Theme')}
            description={t('AMOLED is the dark theme on true black, which saves power on OLED screens.')}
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
            description={t('Auto follows your phone or browser: Romanian if it’s set to Romanian, English otherwise.')}
          >
            <Segmented<LanguagePref>
              value={language}
              onChange={setLanguage}
              options={[
                { value: 'system', label: t('Auto') },
                ...LANGUAGE_OPTIONS.map((o) => ({ value: o.value as LanguagePref, label: o.label })),
              ]}
            />
          </Row>
          {snowSeason() && (
            <Row
              title={t('Snow')}
              description={t('Light snow falls over the app until the end of January. Shake your phone for a snow globe.')}
              note={motion === 'denied' ? t('Shaking isn’t allowed. You can allow motion for this site in Safari’s settings.') : undefined}
            >
              <div className="flex items-center gap-3">
                {snow && motionNeedsPermission() && motion !== 'granted' && (
                  <button
                    type="button"
                    onClick={() => { void askMotionPermission().then((ok) => setMotion(ok ? 'granted' : 'denied')); }}
                    className="
                      min-h-[36px] px-4 rounded-full
                      bg-[color:var(--color-canvas-2)] border border-[color:var(--color-line)]
                      text-[12px] font-semibold text-[color:var(--color-text-1)]
                    "
                  >
                    {t('Allow shaking')}
                  </button>
                )}
                <Toggle value={snow} onChange={setSnow} />
              </div>
            </Row>
          )}
          <Row
            title={t('App logo')}
            description={t(LOGO_HELP[logoHelp()])}
          >
            <select
              value={logoStyle}
              onChange={(e) => { setLogoStyle(e.target.value as LogoStyle); setLogoChanged(true); }}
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
          {logoChanged && canRestartApp() && (
            <div className="px-4 pb-4 flex flex-col items-start gap-2">
              <p role="status" className="text-[12px] font-medium text-[color:var(--color-gold)]">
                {t('The home-screen icon changes when OpenTB restarts.')}
              </p>
              <button
                type="button"
                onClick={restartApp}
                className="
                  min-h-[36px] px-4 rounded-full
                  bg-[color:var(--color-primary)] text-[color:var(--color-primary-ink)]
                  text-[13px] font-semibold
                "
              >
                {t('Restart OpenTB')}
              </button>
            </div>
          )}
        </Group>
      )}
      {page === 'map' && (
        <>
          <Group label={t('With a stop open')}>
            <Row
              title={t('Vehicles and routes on the map')}
              description={t('The map shows the vehicles coming to the stop and the routes they take, and follows them.')}
            >
              <Toggle value={mapApproach} onChange={setMapApproach} />
            </Row>
            {mapApproach && <Row
              title={t('Map vehicles per line')}
              description={t('How many of each line’s vehicles the map shows, up to Vehicles per line in Arrivals. 0 shows none.')}
            >
              <Stepper
                value={mapVehiclesPerLine}
                min={0}
                max={vehiclesPerLine}
                onChange={setMapVehiclesPerLine}
              />
            </Row>}
          </Group>
          <Group label={t('On the map')}>
          <Row
            title={t('Smooth vehicle movement')}
            description={t('On route: live vehicles drive along their line until the next position comes in. Glide: a short slide to each new position. Off: they jump to it. With battery saver on, On route works like Glide.')}
          >
            <Segmented<VehicleMotion>
              value={vehicleMotion}
              onChange={setVehicleMotion}
              options={[
                { value: 'route', label: t('On route') },
                { value: 'glide', label: t('Glide') },
                { value: 'off', label: t('Off') },
              ]}
            />
          </Row>
          <Row
            title={t('Animate stop groups')}
            description={t('The green circles fly apart and together as you zoom. Off zooms more smoothly on slower phones.')}
          >
            <Toggle value={clusterAnimation} onChange={setClusterAnimation} />
          </Row>
          <Row
            title={t('Other stops while one is open')}
            description={t('With a stop open, the map shows only it until you zoom in to this level. The higher the number, the more you zoom in to see the rest.')}
          >
            <Slider
              value={selectedOnlyZoom}
              min={SELECTED_ONLY_MIN}
              max={SELECTED_ONLY_NEVER}
              onChange={setSelectedOnlyZoom}
              label={t('Other stops while one is open')}
              format={(n) => (n >= SELECTED_ONLY_NEVER ? t('Never') : String(n))}
            />
          </Row>
          <Row
            title={t('Weather hours')}
            description={t('Hours of weather on the map, starting with the current one. 0 hides it.')}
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
          <Group label={t('For developers')}>
            <Row
              title={t('Show data source overlay')}
              description={t('A badge on the map saying whether routes, stops and vehicles came from info.stb or GTFS.')}
            >
              <Toggle value={debugMode} onChange={setDebugMode} />
            </Row>
          </Group>
        </>
      )}
      {page === 'device' && (
        <Group>
          <DeviceNameRow />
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
          <AdminEntryRow />
        </Group>
      )}
      {page === 'report' && <FeedbackForm heading={false} />}
      {page === 'about' && (
        <Group>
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
          <ValueRow title={t('Map data')}>
            <a
              href="https://www.openstreetmap.org/copyright"
              target="_blank"
              rel="noreferrer"
              className="inline-block -my-2 py-2 text-[14px] desktop:text-[13px] text-[color:var(--color-primary-text)] hover:underline"
            >
              © OpenStreetMap
            </a>
          </ValueRow>
          <ValueRow title={t('Weather data')}>
            <a
              href="https://open-meteo.com/"
              target="_blank"
              rel="noreferrer"
              className="inline-block -my-2 py-2 text-[14px] desktop:text-[13px] text-[color:var(--color-primary-text)] hover:underline"
            >
              Open-Meteo
            </a>
          </ValueRow>
          <ValueRow title={t('Lineage')}>
            <span className="text-[14px] desktop:text-[13px] text-[color:var(--color-text-2)]">{t('Inspired by NexTB')}</span>
          </ValueRow>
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
      )}
      {page === 'changelog' && <Changelog />}
      {page === 'admins' && (
        <>
          <AdminPeople />
          {adminMe.admin && <div className="mt-5"><AccessAdmin /></div>}
        </>
      )}
      {page === 'infostb' && <ThrottleLog />}
      {page === 'apis' && <ApiStatusPage />}
      {page === 'feedback' && <FeedbackList />}
      {page === 'messages' && <DeviceMessageAdmin />}
      {page === 'vehicles' && <UnknownVehicles />}
      {page === 'ratings' && <MotionRatingsAdmin />}
    </>
  );
}

// The bottom of Settings: a short plain list, no card. The server's version
// and the app's (the Android app's own, the web app's in a browser), and in
// the Android app the update check, which runs by itself when Settings
// opens, with an Update button when GitHub has a newer version
// (android/ Updater installs it without leaving the app).
// This device's name (DeviceNameDialog), which every device has.
function DeviceNameRow() {
  const t = useT();
  const name = useSettings((s) => s.deviceName);
  const [editing, setEditing] = useState(false);
  return (
    <>
      <Row title={t('Device name')} description={name.trim()}>
        <button type="button" onClick={() => setEditing(true)} className="btn-secondary px-3 py-1.5 text-[13px]">
          {t('Change')}
        </button>
      </Row>
      {editing && <DeviceNameDialog onClose={() => setEditing(false)} />}
    </>
  );
}

// Not an admin here: the way in, to sign in or set the server up.
function AdminEntryRow() {
  const t = useT();
  const navigate = useNavigate();
  const me = useAdminMe();
  if (me.admin) return null;
  return (
    <Row
      title={t('Admins')}
      description={me.unclaimed
        ? t('Nobody runs this server yet: set it up with the code from the server.')
        : t('Run this server? Sign in here.')}
    >
      <button type="button" onClick={() => navigate('/settings/admins')} className="btn-secondary px-3 py-1.5 text-[13px]">
        {t('Open')}
      </button>
    </Row>
  );
}

function Versions() {
  const t = useT();
  const [server, setServer] = useState<string | null | undefined>(undefined);
  useEffect(() => {
    let live = true;
    fetchServerVersion().then((v) => live && setServer(v), () => live && setServer(null));
    return () => { live = false; };
  }, []);
  return (
    <div className="px-1 pt-1 space-y-1.5 text-[12px] text-[color:var(--color-text-3)]">
      <Line label={t('Server version')} value={server === undefined ? '…' : server ?? t('unknown')} />
      <Line label={t('App version')} value={appVersion() ?? __APP_VERSION__} />
      {isAndroidApp() && <AppUpdates />}
    </div>
  );
}

function Line({ label, value }: { label: string; value: string }) {
  return (
    <p data-setting={label} className="flex justify-between gap-3">
      <span>{label}</span>
      <span className="tabular-nums text-[color:var(--color-text-2)]">{value}</span>
    </p>
  );
}

function AppUpdates() {
  const t = useT();
  const [status, setStatus] = useState<'idle' | 'checking' | 'error' | 'checked' | 'started'>('idle');
  const [info, setInfo] = useState<AppUpdate | null>(null);
  const check = async () => {
    setStatus('checking');
    try { setInfo(await checkAppUpdate()); setStatus('checked'); } catch { setStatus('error'); }
  };
  useEffect(() => { check(); }, []);
  // Apps from before the server updates can only ask GitHub, which hides
  // the releases now: they need the new APK installed by hand once.
  const canInstall = updatesFromServer();
  const note = status === 'checking' ? t('Checking…')
    : status === 'error' ? t('Couldn’t check for updates. Check your connection and try again.')
    : status === 'started' ? t('Downloading the update at the top of the screen. You can keep using OpenTB meanwhile; Android may ask you to confirm it.')
    : info ? (info.newer
      ? t('Version {v} is available.', { v: info.latest }) + (canInstall ? '' : ' ' + t('This version of the app can’t download it by itself: install the new APK by hand once, and later updates happen right here.'))
      : t('You have the latest version.'))
    : '';
  return (
    <div data-setting={t('App updates')} className="flex flex-wrap items-center justify-between gap-x-3 gap-y-2 pt-0.5">
      {/* The answer to the check reads in green; only a failed check is red. */}
      <span
        role="status"
        className={`min-w-0 flex-[1_1_12rem] ${status === 'error' ? 'font-medium text-[color:var(--color-danger)]'
          : status === 'checked' || status === 'started' ? 'font-medium text-[color:var(--color-primary-text)]'
          : ''}`}
      >
        {note}
      </span>
      <span className="shrink-0 flex items-center gap-2">
        {/* Stays after a tap: the first time, Android asks for permission
            to install, and the update goes on once it's given. */}
        {info?.newer && canInstall && (
          <button
            type="button"
            onClick={() => { installAppUpdate(info.tag); setStatus('started'); }}
            className="btn-primary px-3 py-1 text-[12px] whitespace-nowrap"
          >
            {t('Update to {v}', { v: info.latest })}
          </button>
        )}
        <button
          type="button"
          onClick={check}
          disabled={status === 'checking'}
          className="btn-secondary px-3 py-1 text-[12px] whitespace-nowrap"
        >
          {t('Check for updates')}
        </button>
      </span>
    </div>
  );
}

function Group({ label, children }: { label?: string; children: React.ReactNode }) {
  return (
    <section>
      {label && (
        <h2 className="px-4 mb-1.5 text-[12px] font-semibold uppercase tracking-[0.06em] text-[color:var(--color-text-3)]">
          {label}
        </h2>
      )}
      <div className="card divide-y divide-[color:var(--color-line-soft)]">
        {children}
      </div>
    </section>
  );
}

// What the logo setting does to the home-screen icon depends on where
// OpenTB runs. The Android app switches it itself. An iPhone keeps the
// icon a Home Screen web app was added with. Chrome on Android updates an
// installed web app's icon by itself, but only when it next checks the
// app (about once a day, on opening it) and it may ask first.
const LOGO_HELP = {
  app: 'Changes the logo in the app and on your home screen. The home-screen icon changes when OpenTB restarts.',
  oldApp: 'Changes the logo in the app and on your home screen. The home-screen icon changes when you leave the app.',
  iosHome: 'Changes the logo in the app right away. iPhones keep the home-screen icon OpenTB had when it was added: to change it, remove OpenTB from the Home Screen and add it again (Share, then Add to Home Screen).',
  androidHome: 'Changes the logo in the app right away. Chrome changes the home-screen icon by itself the next time it checks OpenTB, usually within a day of opening it, and may ask you first.',
  browser: 'Changes the logo in the app and the browser tab right away. The home-screen icon uses the logo chosen when you install the app; reinstall to change it.',
} as const;

function logoHelp(): keyof typeof LOGO_HELP {
  if (isAndroidApp()) return canRestartApp() ? 'app' : 'oldApp';
  const installed = ['standalone', 'fullscreen', 'minimal-ui'].some((m) => matchMedia(`(display-mode: ${m})`).matches)
    || (navigator as Navigator & { standalone?: boolean }).standalone === true;
  if (!installed) return 'browser';
  return phoneOs() === 'ios' ? 'iosHome' : 'androidHome';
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
    // The text keeps at least 14rem: a control too wide to sit beside
    // that (the theme picker on a phone) goes underneath it instead of
    // squeezing the text to a word per line.
    <div data-setting={title} className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2.5 px-4 py-3 min-h-[52px] desktop:py-2.5 desktop:min-h-[44px]">
      <div className="min-w-0 flex-[1_1_14rem]">
        <p className="text-[15px] desktop:text-[14px] font-medium text-[color:var(--color-text-1)]">{title}</p>
        {description && (
          <p className="mt-0.5 text-[13px] desktop:text-[12px] leading-snug text-[color:var(--color-text-2)]">{description}</p>
        )}
        {note && (
          <p role="status" className="mt-1 text-[13px] desktop:text-[12px] font-medium text-[color:var(--color-gold)]">{note}</p>
        )}
      </div>
      <div className="shrink-0 max-w-full">{children}</div>
    </div>
  );
}

// A name and a short value on one line, the value at the end: for short
// facts such as the credits, which never need the room a control does.
function ValueRow({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <div data-setting={title} className="flex items-center justify-between gap-4 px-4 py-3 min-h-[52px] desktop:py-2.5 desktop:min-h-[44px]">
      <p className="min-w-0 text-[15px] desktop:text-[14px] font-medium text-[color:var(--color-text-1)]">{title}</p>
      <div className="shrink-0 text-right">{children}</div>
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
          w-9 h-9 rounded-full
          text-[color:var(--color-text-2)] hover:text-[color:var(--color-text-1)]
          disabled:opacity-40 disabled:cursor-not-allowed
          flex items-center justify-center text-lg font-bold
        "
        aria-label={ariaDecrease}
      >
        −
      </button>
      <span className="min-w-[28px] text-center text-[15px] font-bold tabular-nums text-[color:var(--color-text-1)]">
        {value}
      </span>
      <button
        onClick={() => onChange(value + 1)}
        disabled={value >= max}
        className="
          w-9 h-9 rounded-full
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
        relative inline-flex items-center shrink-0
        w-[50px] h-[30px] rounded-full
        transition-colors
        ${value
          ? 'bg-[color:var(--color-primary)]'
          : 'bg-[color:var(--color-text-3)]'}
      `}
    >
      <span
        className={`
          absolute top-[2px]
          w-[26px] h-[26px] rounded-full bg-white shadow
          transition-transform
          ${value ? 'translate-x-[22px]' : 'translate-x-[2px]'}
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
            min-h-[32px] px-3.5 rounded-full text-[13px] font-semibold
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
