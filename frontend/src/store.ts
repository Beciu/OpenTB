// Before this store reads storage: in the Android app, the favourites and
// settings brought from the server's other address (lib/appState).
import './lib/appState';
import { create } from 'zustand';
import { persist } from 'zustand/middleware';
import type { StopArrivalsSource } from './types';
import { DEFAULT_LOGO_STYLE, type LogoStyle } from './lib/brand';

type SettingsState = {
  arrivalsSource: StopArrivalsSource;
  setArrivalsSource: (s: StopArrivalsSource) => void;
  // How many upcoming vehicles to render per line in the arrivals panel.
  vehiclesPerLine: number;
  setVehiclesPerLine: (n: number) => void;
  // How many live vehicles per line to render on the catalog map when
  // a stop is selected. Caps the "approaching vehicles" overlay so a
  // single line's pile-up doesn't clutter the map.
  mapVehiclesPerLine: number;
  setMapVehiclesPerLine: (n: number) => void;
  // With a stop selected, the map shows its approaching vehicles, the
  // routes they take to the stop and follows them. Off, it shows only
  // the stop itself (mapVehiclesPerLine is kept for when it is back on).
  mapApproach: boolean;
  setMapApproach: (b: boolean) => void;
  // How far ahead the GTFS schedule lookup runs, in seconds. Caps how
  // far in the future a "scheduled" arrival can surface. Default 2 h.
  arrivalsHorizonSec: number;
  setArrivalsHorizonSec: (s: number) => void;
  // Debug mode: shows the floating data-source badge on relevant pages
  // (line detail, arrivals panel). Off by default; primarily for
  // diagnosing whether a given response is info.stb-sourced or a GTFS
  // fallback. No effect on data fetched, only on UI overlays.
  debugMode: boolean;
  setDebugMode: (b: boolean) => void;
  // Which of the four logo colour schemes the app wears (see lib/brand).
  logoStyle: LogoStyle;
  setLogoStyle: (s: LogoStyle) => void;
  // How many hours of weather the map's weather strip shows, starting
  // with the current one. The strip shows fewer when the top bar has no
  // room for them all (lib/weatherFit). 0 turns the strip off.
  weatherHours: number;
  setWeatherHours: (n: number) => void;
  // STB's warnings on each line in the arrivals tab: a problem shows
  // while it lasts and this many hours once it is solved; other notices
  // this many hours after they were posted. 0 turns them off there.
  alertHours: number;
  setAlertHours: (n: number) => void;
  // On a card wide enough (not a phone), show every vehicle detail even
  // with no data (placeholders, 0 passengers); off, or on a narrow card,
  // show only what the feed gives (ArrivalsPanel's VehicleCard).
  cardAllDetails: boolean;
  setCardAllDetails: (b: boolean) => void;
  // Favourite-stop notifications (lib/push): the general setting, and
  // per stop either 'default' (follow the general one) or its own.
  // 'all' = disruptions and "back to normal", 'problems' = disruptions
  // only; route changes (new routes, event diversions) are on top.
  notifyMode: NotifyMode;
  notifyRouteChanges: boolean;
  notifyStops: Record<string, StopNotify>;
  setNotifyMode: (m: NotifyMode) => void;
  setNotifyRouteChanges: (b: boolean) => void;
  setStopNotify: (stopId: string, n: Partial<StopNotify>) => void;
  // Lines followed with the bell on the Lines tab, oldest first, each
  // with the same choices as a favourite stop.
  notifyLines: Record<string, StopNotify>;
  // This device's name ("Andrei's phone"), which every device has
  // (components/DeviceNameDialog); kept in files on the server. Confirmed
  // once the person has seen it in the prompt and saved it.
  deviceName: string;
  setDeviceName: (name: string) => void;
  deviceNameConfirmed: boolean;
  setLineNotify: (routeId: string, n: Partial<StopNotify>) => void;
  unfollowLine: (routeId: string) => void;
  // The green stop bubbles fly apart and together as the map zooms
  // (ClusterCanvasLayer); off, they just swap at each zoom step.
  clusterAnimation: boolean;
  setClusterAnimation: (b: boolean) => void;
  // While a stop is selected, the map shows only it (and the stops open
  // with it) below this zoom; from it in, every place again. SELECTED_ONLY_NEVER: always only it.
  selectedOnlyZoom: number;
  setSelectedOnlyZoom: (z: number) => void;
  // Live vehicles glide to each new position instead of jumping.
  vehicleGlide: boolean;
  setVehicleGlide: (b: boolean) => void;
  // Colour theme. Dark is the default; 'light' and 'amoled' swap the
  // palette via data-theme on <html> (see styles.css).
  theme: Theme;
  setTheme: (t: Theme) => void;
  // Interface language. 'system' (the default) follows the device's
  // language (lib/i18n's systemLang); 'en' / 'ro' pin one.
  language: LanguagePref;
  setLanguage: (l: LanguagePref) => void;
  // Simple mode (components/SimpleHome): one screen with big text, for
  // people who only want their stop's next arrivals.
  simpleMode: boolean;
  setSimpleMode: (b: boolean) => void;
  // Snow over the app while its season lasts (components/Snowfall).
  snow: boolean;
  setSnow: (b: boolean) => void;
};

export const MAX_WEATHER_HOURS = 12;
export const MAX_ALERT_HOURS = 24;
// The zoom setting's range; at NEVER the other places never come back.
export const SELECTED_ONLY_MIN = 13;
export const SELECTED_ONLY_NEVER = 20;
export type NotifyMode = 'all' | 'problems' | 'off';
export type StopNotify = { mode: NotifyMode | 'default'; routeChanges: boolean | 'default' };
export const STOP_NOTIFY_DEFAULT: StopNotify = { mode: 'default', routeChanges: 'default' };

export type Language = 'en' | 'ro';
export type LanguagePref = Language | 'system';
export type Theme = 'dark' | 'light' | 'amoled';

export const useSettings = create<SettingsState>()(
  persist(
    (set, get) => ({
      arrivalsSource: 'both',
      setArrivalsSource: (s) => set({ arrivalsSource: s }),
      vehiclesPerLine: 4,
      setVehiclesPerLine: (n) => {
        // Cap the map-overlay cap when lowering the panel cap below it.
        // The map cap is meaningfully a subset of what the panel shows,
        // so letting it exceed the panel cap would surface vehicles on
        // the map that don't appear in the side panel.
        const v = Math.max(1, Math.min(12, Math.floor(n)));
        const m = Math.min(get().mapVehiclesPerLine, v);
        set({ vehiclesPerLine: v, mapVehiclesPerLine: m });
      },
      mapVehiclesPerLine: 2,
      setMapVehiclesPerLine: (n) => {
        // Clamp at write time so the persisted value never exceeds the
        // panel cap; the SettingsPage stepper enforces this in the UI
        // via its max prop, but the store guards against direct callers
        // (and any pre-existing persisted state from earlier versions).
        // Minimum is 0 — that's the off-switch for both the on-map
        // vehicle markers and the approach-polyline overlay.
        const cap = get().vehiclesPerLine;
        set({ mapVehiclesPerLine: Math.max(0, Math.min(cap, Math.floor(n))) });
      },
      mapApproach: true,
      setMapApproach: (b) => set({ mapApproach: !!b }),
      arrivalsHorizonSec: 7200,
      setArrivalsHorizonSec: (s) => set({ arrivalsHorizonSec: Math.max(60, Math.min(24 * 3600, Math.floor(s))) }),
      debugMode: false,
      setDebugMode: (b) => set({ debugMode: !!b }),
      logoStyle: DEFAULT_LOGO_STYLE,
      setLogoStyle: (s) => set({ logoStyle: s }),
      weatherHours: 3,
      setWeatherHours: (n) => set({ weatherHours: Math.max(0, Math.min(MAX_WEATHER_HOURS, Math.round(n))) }),
      alertHours: 12,
      cardAllDetails: true,
      setCardAllDetails: (b) => set({ cardAllDetails: !!b }),
      notifyMode: 'off',
      notifyRouteChanges: false,
      notifyStops: {},
      notifyLines: {},
      deviceName: '',
      setDeviceName: (name) => set({ deviceName: name.replace(/[,"]/g, '').slice(0, 40) }),
      deviceNameConfirmed: false,
      setNotifyMode: (m) => set({ notifyMode: m }),
      setNotifyRouteChanges: (b) => set({ notifyRouteChanges: !!b }),
      setLineNotify: (routeId, n) => set((s) => ({
        notifyLines: { ...s.notifyLines, [routeId]: { ...STOP_NOTIFY_DEFAULT, ...s.notifyLines[routeId], ...n } },
      })),
      unfollowLine: (routeId) => set((s) => {
        const { [routeId]: _gone, ...rest } = s.notifyLines;
        return { notifyLines: rest };
      }),
      setStopNotify: (stopId, n) => set((s) => ({
        notifyStops: { ...s.notifyStops, [stopId]: { ...STOP_NOTIFY_DEFAULT, ...s.notifyStops[stopId], ...n } },
      })),
      setAlertHours: (n) => set({ alertHours: Math.max(0, Math.min(MAX_ALERT_HOURS, Math.round(n))) }),
      clusterAnimation: true,
      setClusterAnimation: (b) => set({ clusterAnimation: !!b }),
      // One step further in than the old fixed 16 (the user's call, 2026-11-15).
      selectedOnlyZoom: 17,
      setSelectedOnlyZoom: (z) => set({ selectedOnlyZoom: Math.max(SELECTED_ONLY_MIN, Math.min(SELECTED_ONLY_NEVER, Math.round(z))) }),
      vehicleGlide: true,
      setVehicleGlide: (b) => set({ vehicleGlide: !!b }),
      theme: 'dark',
      setTheme: (t) => set({ theme: t }),
      language: 'system',
      setLanguage: (l) => set({ language: l }),
      simpleMode: false,
      // Simple mode starts on the dark theme, the easiest on the eyes here.
      setSimpleMode: (b) => set(b ? { simpleMode: true, theme: 'dark' } : { simpleMode: false }),
      snow: true,
      setSnow: (b) => set({ snow: !!b }),
    }),
    {
      name: 'opentb-settings',
      // v1: the language follows the device by default. Before, English
      // was the default, so a stored 'en' can't be told from a choice:
      // it goes back to following the device (an English device keeps
      // English). A stored 'ro' was always picked, so it stays.
      version: 1,
      migrate: (persisted, from) => {
        const s = (persisted ?? {}) as Partial<SettingsState>;
        if (from < 1 && s.language === 'en') s.language = 'system';
        return s as SettingsState;
      },
    },
  ),
);
