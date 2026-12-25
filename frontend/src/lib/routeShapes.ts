// Route shapes for the lines whose vehicles a map draws (MapPage, simple
// mode's map): vehicles glide along them and their paths are drawn on them.
import { useCallback, useEffect, useRef, useState } from 'react';
import { fetchRouteShape } from '../api';
import type { ArrivalLine, RouteShapeResponse } from '../types';

// How soon an incomplete route shape (failed, degraded, a direction
// missing) is asked for again. See the shape cache below.
const SHAPE_RETRY_MS = 60_000;
// A busy stop's shapes land one after another, and each redraws every
// path: those landing this close together are drawn at once.
const SHAPES_TOGETHER_MS = 80;

function shapeComplete(s: RouteShapeResponse | null): boolean {
  return !!s && !s.degraded && s.tour.length > 1 && s.retour.length > 1;
}

// The newer shape, except where it lost a direction the older one had.
function mergeShapes(prev: RouteShapeResponse | null, next: RouteShapeResponse): RouteShapeResponse {
  if (!prev) return next;
  return {
    ...next,
    tour: next.tour.length > 1 ? next.tour : prev.tour,
    retour: next.retour.length > 1 ? next.retour : prev.retour,
  };
}

export function useRouteShapes(lines: ArrivalLine[], enabled = true) {
  // Shape cache shared with StopApproachPolylines. Lives as long as the
  // map that uses it, so it survives stop re-clicks. A shape that came back failed, degraded or
  // with a direction missing is asked for again after SHAPE_RETRY_MS:
  // cached for good, one throttled reply left a line without approach
  // paths until the page was reloaded. Each direction keeps the best
  // copy seen, so a worse retry never erases a good one. Requests are
  // not cancelled when the arrivals refresh, only when the page goes.
  const shapeCacheRef = useRef<Map<string, { shape: RouteShapeResponse | null; at: number }>>(new Map());
  const shapeInflightRef = useRef<Set<string>>(new Set());
  const shapeAbortRef = useRef<AbortController | null>(null);
  const tickRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const [shapesVersion, setShapesVersion] = useState(0);
  useEffect(() => {
    const ctrl = new AbortController();
    shapeAbortRef.current = ctrl;
    return () => ctrl.abort();
  }, []);
  useEffect(() => {
    if (!enabled) return;
    const now = Date.now();
    for (const line of lines) {
      const id = String(line.id);
      const hit = shapeCacheRef.current.get(id);
      if (shapeInflightRef.current.has(id) || (hit && (shapeComplete(hit.shape) || now - hit.at < SHAPE_RETRY_MS))) continue;
      shapeInflightRef.current.add(id);
      fetchRouteShape(id, shapeAbortRef.current?.signal)
        .then((res) => {
          const prev = shapeCacheRef.current.get(id)?.shape ?? null;
          shapeCacheRef.current.set(id, { shape: mergeShapes(prev, res), at: Date.now() });
        })
        .catch(() => {
          const prev = shapeCacheRef.current.get(id)?.shape ?? null;
          shapeCacheRef.current.set(id, { shape: prev, at: Date.now() });
        })
        .finally(() => {
          shapeInflightRef.current.delete(id);
          tickRef.current ??= setTimeout(() => {
            tickRef.current = null;
            if (!shapeAbortRef.current?.signal.aborted) setShapesVersion((v) => v + 1);
          }, SHAPES_TOGETHER_MS);
        });
    }
  }, [lines, enabled]);
  const getShape = useCallback(
    (routeId: string): RouteShapeResponse | null => shapeCacheRef.current.get(routeId)?.shape ?? null,
    [],
  );
  return { getShape, shapesVersion };
}
