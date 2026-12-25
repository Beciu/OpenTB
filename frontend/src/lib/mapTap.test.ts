import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type L from 'leaflet';
import { tapThenAct } from './mapTap';

const zoomed = vi.fn();
const map = { getZoom: () => 15, setZoomAround: zoomed } as unknown as L.Map;
const at = { containerPoint: { x: 1, y: 1 } } as unknown as L.LeafletMouseEvent;

describe('taps on a stop or vehicle', () => {
  beforeEach(() => { vi.useFakeTimers(); zoomed.mockClear(); });
  afterEach(() => { vi.runAllTimers(); vi.useRealTimers(); });

  it('a double tap zooms in and opens nothing', () => {
    const open = vi.fn();
    tapThenAct(map, at, open);
    vi.advanceTimersByTime(200);
    tapThenAct(map, at, open);
    vi.advanceTimersByTime(1000);
    expect(zoomed).toHaveBeenCalledTimes(1);
    expect(open).not.toHaveBeenCalled();
  });

  it('a single tap opens it', () => {
    const open = vi.fn();
    tapThenAct(map, at, open);
    vi.advanceTimersByTime(300);
    expect(open).toHaveBeenCalledTimes(1);
    expect(zoomed).not.toHaveBeenCalled();
  });
});
