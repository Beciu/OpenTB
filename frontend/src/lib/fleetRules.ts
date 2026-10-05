// Rules for the AC tab's vehicle number (pages/FaultyPage), from the
// fleet numbers in backend/data (vehicles.csv per tram, ranges.csv per
// bus and trolleybus batch):
//   - digits only, no leading zeros, at most 4 digits: every known
//     number fits (trams 5-4049, trolleybuses 5100-5622, buses
//     4100-7300, regional STV buses 8000s);
//   - as the number is typed, the server says what it is, so the rider
//     sees "Tram · Bucur LF" and can tell a typo;
//   - a number we don't know only gets a warning (the data isn't
//     complete, e.g. the regional buses);
//   - any vehicle can be reported, even a model listed without AC: it
//     may have been fitted with AC since (resolveAc lets reports win).

import { useEffect, useState } from 'react';
import { fetchFleetInfo, type FleetInfo } from '../api';

export const FLEET_MAX_DIGITS = 4;

export function cleanFleetInput(raw: string): string {
  return raw.replace(/\D/g, '').replace(/^0+/, '').slice(0, FLEET_MAX_DIGITS);
}

const cache = new Map<string, FleetInfo>();

// What the typed number is, once typing pauses; null while unknown.
export function useFleetInfo(fleet: string): FleetInfo | null {
  const [info, setInfo] = useState<FleetInfo | null>(() => cache.get(fleet) ?? null);
  useEffect(() => {
    if (!fleet) { setInfo(null); return; }
    const hit = cache.get(fleet);
    if (hit) { setInfo(hit); return; }
    setInfo(null);
    const ac = new AbortController();
    const timer = setTimeout(() => {
      fetchFleetInfo(fleet, ac.signal)
        .then((r) => { cache.set(fleet, r); setInfo(r); })
        .catch(() => undefined);
    }, 250);
    return () => { clearTimeout(timer); ac.abort(); };
  }, [fleet]);
  return info && info.fleet === fleet ? info : null;
}
