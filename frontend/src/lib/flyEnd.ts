// Leaflet 1.9: a flyTo cut short (a drag or pinch mid-flight, the locate
// button, a new stop) only cancels its next frame. Its zoomend and moveend
// never fire, and those are what re-project the drawn lines and circles
// and re-cluster the stops at the new zoom: approach paths were left drawn
// for the old zoom, in the wrong place (a bus route through a park), until
// the next real zoom. Here a cut-short flight ends like a finished one.
// Also: a map with no size jumps instead of flying (see flyTo below).

import L from 'leaflet';

type FlyMap = L.Map & {
  _stop(): FlyMap;
  _moveEnd(zoomChanged: boolean): FlyMap;
  _opentbFlying?: boolean;
  _opentbStarting?: boolean;
};

const proto = L.Map.prototype as unknown as FlyMap;
const flyTo = proto.flyTo;
const stop = proto._stop;
const moveEnd = proto._moveEnd;

proto.flyTo = function (this: FlyMap, ...args: Parameters<L.Map['flyTo']>) {
  // A map with no size yet (a tab opened in the background) can't fly:
  // Leaflet divides by its width and throws "Invalid LatLng (NaN, NaN)",
  // which took the whole map page down. It jumps there instead.
  const size = this.getSize();
  if (!size.x || !size.y) return this.setView(args[0], args[1] ?? this.getZoom(), { animate: false });
  this._stop();   // ends a flight still under way
  // flyTo calls _stop itself before it starts: that call marks it flying.
  this._opentbStarting = L.Browser.any3d && args[2]?.animate !== false;
  try {
    return flyTo.apply(this, args);
  } finally {
    this._opentbStarting = false;
  }
};

proto._stop = function (this: FlyMap) {
  stop.call(this);
  if (this._opentbStarting) {
    this._opentbStarting = false;
    this._opentbFlying = true;
  } else if (this._opentbFlying) {
    this._opentbFlying = false;
    this._moveEnd(true);
  }
  return this;
};

proto._moveEnd = function (this: FlyMap, zoomChanged: boolean) {
  this._opentbFlying = false;
  return moveEnd.call(this, zoomChanged);
};
