import { useEffect, useRef, useState } from 'react';
import { fetchStopArrivals } from '../api';
import type { StopArrivalsResponse, StopArrivalsSource, VehicleClass } from '../types';

// The arrivals of every stop open on the map (one, or several open
// together), each refreshed on its own. A stop added to the open ones
// starts loading while the others keep what they show; a stop closed
// stops asking. Changing where arrivals come from, how far ahead they
// go or the vehicle filter starts every stop over.
//
// Per stop, as the single stop did before: on opening, the timetable is
// asked for too and shown until the live reply lands (the live times
// take the backend seconds at a busy stop, one info.stb call per line,
// the timetable a few milliseconds). The next refresh is timed from each
// reply, so the refresh bar's full drain is honoured.

export type StopArrivalsState = {
  data: StopArrivalsResponse | null;
  // `data` is only the stop's timetable so far.
  timetableOnly: boolean;
  loading: boolean;
  error: string | null;
  // When the last live reply landed (ms).
  updatedAt: number | null;
};

export const EMPTY_ARRIVALS: StopArrivalsState = { data: null, timetableOnly: false, loading: false, error: null, updatedAt: null };

type Options = {
  source: StopArrivalsSource;
  horizonSec: number;
  classes?: VehicleClass[];
  refreshMs: number;
};

export function useStopsArrivals(stopIds: string[], opts: Options): Record<string, StopArrivalsState> {
  const [byStop, setByStop] = useState<Record<string, StopArrivalsState>>({});
  // A running refresh loop per stop: calling it stops the loop.
  const loops = useRef(new Map<string, () => void>());
  const sig = `${opts.source}|${opts.horizonSec}|${opts.classes?.join(',') ?? ''}`;
  const sigRef = useRef(sig);
  const optsRef = useRef(opts);
  optsRef.current = opts;
  const idsKey = stopIds.join('|');

  useEffect(() => {
    const ids = idsKey ? idsKey.split('|') : [];
    if (sigRef.current !== sig) {
      for (const stop of loops.current.values()) stop();
      loops.current.clear();
      sigRef.current = sig;
    }
    for (const [id, stop] of loops.current) {
      if (!ids.includes(id)) { stop(); loops.current.delete(id); }
    }
    for (const id of ids) {
      if (!loops.current.has(id)) loops.current.set(id, startLoop(id, optsRef.current, setByStop));
    }
    setByStop((prev) => {
      const next: Record<string, StopArrivalsState> = {};
      for (const id of ids) next[id] = prev[id] ?? { ...EMPTY_ARRIVALS, loading: true };
      return next;
    });
  }, [idsKey, sig]);

  useEffect(() => () => {
    for (const stop of loops.current.values()) stop();
    loops.current.clear();
  }, []);

  return byStop;
}

function startLoop(
  stopId: string,
  opts: Options,
  setByStop: React.Dispatch<React.SetStateAction<Record<string, StopArrivalsState>>>,
): () => void {
  let cancelled = false;
  let timer: ReturnType<typeof setTimeout> | null = null;
  let controller: AbortController | null = null;
  let first = true;
  const patch = (p: Partial<StopArrivalsState>) => {
    if (cancelled) return;
    setByStop((prev) => (stopId in prev ? { ...prev, [stopId]: { ...prev[stopId], ...p } } : prev));
  };
  // Drop what an earlier loop left, so the panel skeletons meanwhile.
  setByStop((prev) => ({ ...prev, [stopId]: { ...EMPTY_ARRIVALS, loading: true } }));

  const tick = async () => {
    if (cancelled) return;
    const c = new AbortController();
    controller = c;
    patch({ loading: true, error: null });
    let liveIn = false;
    if (first && opts.source === 'both') {
      fetchStopArrivals(stopId, { source: 'schedule', horizonSec: opts.horizonSec, classes: opts.classes, signal: c.signal })
        .then((data) => {
          if (liveIn || c.signal.aborted) return;
          patch({ data, timetableOnly: true });
        })
        .catch(() => { /* the live reply still comes */ });
    }
    first = false;
    try {
      const data = await fetchStopArrivals(stopId, {
        source: opts.source,
        horizonSec: opts.horizonSec,
        // Live entries get lat/lon, for the vehicles on the map.
        withPositions: true,
        classes: opts.classes,
        signal: c.signal,
      });
      liveIn = true;
      if (!c.signal.aborted) patch({ data, timetableOnly: false, updatedAt: Date.now() });
    } catch (err) {
      if (!c.signal.aborted) patch({ error: (err as Error).message });
    } finally {
      if (!c.signal.aborted && !cancelled) {
        patch({ loading: false });
        timer = setTimeout(tick, opts.refreshMs);
      }
    }
  };
  tick();
  return () => {
    cancelled = true;
    if (timer) clearTimeout(timer);
    controller?.abort();
  };
}
