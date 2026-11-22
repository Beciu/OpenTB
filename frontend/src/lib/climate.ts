import { useSyncExternalStore } from 'react';
import { fetchClimateMode } from '../api';

// AC or heating season, as the server decides it (backend weather.
// climateMode: heating while today's median temperature in Bucharest is
// below 18 °C). The badges, the AC tab and its reports follow it. Asked
// once, then every 15 minutes while something shows it; until the first
// answer, the last one this device saw (or May–September: AC).
export type ClimateKind = 'ac' | 'heat';

const KEY = 'opentb-climate';
const REFRESH_MS = 15 * 60_000;

function guess(): ClimateKind {
  try {
    const saved = localStorage.getItem(KEY);
    if (saved === 'ac' || saved === 'heat') return saved;
  } catch { /* storage blocked */ }
  const month = new Date().getMonth() + 1;
  return month >= 5 && month <= 9 ? 'ac' : 'heat';
}

let current: ClimateKind = guess();
let askedAt = 0;
const listeners = new Set<() => void>();

function ask(): void {
  if (Date.now() - askedAt < REFRESH_MS) return;
  askedAt = Date.now();
  fetchClimateMode()
    .then((r) => {
      if (r.mode !== 'ac' && r.mode !== 'heat') return;
      try { localStorage.setItem(KEY, r.mode); } catch { /* storage blocked */ }
      if (r.mode === current) return;
      current = r.mode;
      listeners.forEach((l) => l());
    })
    .catch(() => { askedAt = 0; });
}

function subscribe(l: () => void): () => void {
  listeners.add(l);
  ask();
  const id = setInterval(ask, REFRESH_MS);
  return () => { listeners.delete(l); clearInterval(id); };
}

export const useClimate = (): ClimateKind => useSyncExternalStore(subscribe, () => current, () => current);
