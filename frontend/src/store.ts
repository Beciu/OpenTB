import { create } from 'zustand';
import { persist } from 'zustand/middleware';
import type { StopArrivalsSource } from './types';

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
};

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
    }),
    { name: 'natb-settings' },
  ),
);
