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
  // The green stop bubbles fly apart and together as the map zooms
  // (ClusterCanvasLayer); off, they just swap at each zoom step.
  clusterAnimation: boolean;
  setClusterAnimation: (b: boolean) => void;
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
};

export const MAX_WEATHER_HOURS = 12;
export const MAX_ALERT_HOURS = 24;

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
      arrivalsHorizonSec: 7200,
      setArrivalsHorizonSec: (s) => set({ arrivalsHorizonSec: Math.max(60, Math.min(24 * 3600, Math.floor(s))) }),
      debugMode: false,
      setDebugMode: (b) => set({ debugMode: !!b }),
      logoStyle: DEFAULT_LOGO_STYLE,
      setLogoStyle: (s) => set({ logoStyle: s }),
      weatherHours: 3,
      setWeatherHours: (n) => set({ weatherHours: Math.max(0, Math.min(MAX_WEATHER_HOURS, Math.round(n))) }),
      alertHours: 12,
      setAlertHours: (n) => set({ alertHours: Math.max(0, Math.min(MAX_ALERT_HOURS, Math.round(n))) }),
      clusterAnimation: true,
      setClusterAnimation: (b) => set({ clusterAnimation: !!b }),
      vehicleGlide: true,
      setVehicleGlide: (b) => set({ vehicleGlide: !!b }),
      theme: 'dark',
      setTheme: (t) => set({ theme: t }),
      language: 'system',
      setLanguage: (l) => set({ language: l }),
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
