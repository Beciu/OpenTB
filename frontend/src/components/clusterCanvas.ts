import L from 'leaflet';
import Supercluster from 'supercluster';

// The green stop clusters on the catalog map, painted on one canvas
// instead of one page element per bubble. Grouping is Supercluster's
// (the index MapLibre uses): built once per set of places, then each
// zoom or pan asks it for the bubbles in view, which takes a few
// milliseconds where rebuilding hundreds of bubble elements took ~100.
//
// While Leaflet animates a zoom, the bubbles keep their size and ride
// along with the map. With `animate` on they also fly: out of the bubble
// they split from when zooming in, into the bubble they merge into when
// zooming out, as the old cluster layer did.
//
// Places the grouping leaves on their own are not drawn here; they are
// handed to `onSingles` for the caller to draw (or not) as themselves.
// Places kept out of the grouping that must not end up under a bubble
// (the favourite stops) can be painted over the bubbles (`setOnTop`); a
// tap on one is left to the map's own markers beneath.

export type ClusterPlace = { key: string; lat: number; lon: number };

type Bubble = { id: number; lat: number; lon: number; count: number };
type Drawn = Bubble & { x: number; y: number };
type Flight = { count: number; from: L.Point; to: L.Point };
type OnTop = { lat: number; lon: number };
type Point = { x: number; y: number };

// Same grouping distance as the old layer (maxClusterRadius 50 px).
const RADIUS_PX = 50;
const DISC = 18;
const HALO = 3;
// Room for the shadow around a bubble.
const SHADOW = 10;
// Leaflet's zoom animation: `transform 0.25s cubic-bezier(0, 0, 0.25, 1)`.
const ZOOM_MS = 250;
// Bubbles are worked out and painted this far past each edge of the view
// (in view sizes), so a pan slides already-drawn ones into sight.
const PAD = 0.3;
// Enough resolution for sharp bubbles without a huge canvas on 3x phones.
const MAX_DPR = 2;

// cubic-bezier(0, 0, 0.25, 1) at time k (0..1).
function ease(k: number): number {
  const x = (t: number) => 0.75 * (1 - t) * t * t + t * t * t;
  let lo = 0, hi = 1, t = k;
  for (let i = 0; i < 20; i++) {
    t = (lo + hi) / 2;
    if (x(t) < k) lo = t; else hi = t;
  }
  return 3 * (1 - t) * t * t + t * t * t;
}

// A finished bubble for each number shown so far, in the current theme.
// Kept when the map closes, so coming back to it draws none again.
const sprites = new Map<string, HTMLCanvasElement>();
let look = { dpr: 0, green: '', ink: '', font: '' };

const label = (n: number) => (n > 99 ? '99+' : String(n));

export class ClusterCanvasLayer extends L.Layer {
  private index: Supercluster<{ key: string }>;
  // Supercluster can't be asked anything before its first load().
  private loaded = false;
  private readonly maxZoom: number;
  private animate: boolean;
  private readonly onSingles: (keys: string[]) => void;
  private canvas: HTMLCanvasElement | null = null;
  private ctx: CanvasRenderingContext2D | null = null;
  // Where the canvas's top-left sits in container pixels.
  private origin = L.point(0, 0);
  private dpr = 1;
  private shown: Drawn[] = [];
  private frame = 0;
  private onTop: OnTop[] = [];
  private onTopShown: Point[] = [];
  private drawOnTop: ((ctx: CanvasRenderingContext2D, x: number, y: number) => void) | null = null;
  private onTopHit = 0;

  constructor(opts: { maxZoom: number; animate: boolean; onSingles: (keys: string[]) => void; pane?: string }) {
    super();
    // L.Layer's constructor ignores its argument; options go in here.
    L.setOptions(this, { pane: opts.pane ?? 'overlayPane' });
    this.maxZoom = opts.maxZoom;
    this.animate = opts.animate;
    this.onSingles = opts.onSingles;
    this.index = this.newIndex();
  }

  private newIndex() {
    // extent 256: Leaflet's tile size, so the radius is in screen pixels.
    return new Supercluster<{ key: string }>({ radius: RADIUS_PX, extent: 256, maxZoom: this.maxZoom });
  }

  setPlaces(places: ClusterPlace[]): void {
    this.index = this.newIndex();
    this.index.load(places.map((p) => ({
      type: 'Feature' as const,
      properties: { key: p.key },
      geometry: { type: 'Point' as const, coordinates: [p.lon, p.lat] },
    })));
    this.loaded = true;
    this.update();
  }

  setAnimate(on: boolean): void { this.animate = on; }

  setOnTop(points: OnTop[], draw: (ctx: CanvasRenderingContext2D, x: number, y: number) => void, hitRadius: number): void {
    this.onTop = points;
    this.drawOnTop = draw;
    this.onTopHit = hitRadius;
    this.update(false);
  }

  // Where the bubbles drawn now are, for others to keep clear of.
  bubbleLatLngs(): Array<[number, number]> {
    return this.shown.map((b) => [b.lat, b.lon]);
  }

  onAdd(map: L.Map): this {
    const canvas = document.createElement('canvas');
    canvas.style.position = 'absolute';
    canvas.style.pointerEvents = 'none';
    this.getPane()!.appendChild(canvas);
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d');
    const box = map.getContainer();
    box.addEventListener('click', this.onClick, true);
    box.addEventListener('dblclick', this.onDblClick, true);
    box.addEventListener('mousemove', this.onMove, { passive: true });
    map.on('zoomanim', this.onZoomAnim, this);
    map.on('zoom', this.onZoom, this);
    map.on('moveend resize', this.onSettle, this);
    this.update();
    return this;
  }

  onRemove(map: L.Map): this {
    cancelAnimationFrame(this.frame);
    const box = map.getContainer();
    box.removeEventListener('click', this.onClick, true);
    box.removeEventListener('dblclick', this.onDblClick, true);
    box.removeEventListener('mousemove', this.onMove);
    box.style.cursor = '';
    map.off('zoomanim', this.onZoomAnim, this);
    map.off('zoom', this.onZoom, this);
    map.off('moveend resize', this.onSettle, this);
    this.canvas?.remove();
    this.canvas = null;
    this.ctx = null;
    this.shown = [];
    return this;
  }

  // Bubbles and lone places at `zoom` within `bounds`.
  private query(zoom: number, bounds: L.LatLngBounds): { bubbles: Bubble[]; singles: string[] } {
    const bubbles: Bubble[] = [];
    const singles: string[] = [];
    if (!this.loaded || zoom > this.maxZoom) return { bubbles, singles };
    const bbox: [number, number, number, number] = [bounds.getWest(), bounds.getSouth(), bounds.getEast(), bounds.getNorth()];
    for (const f of this.index.getClusters(bbox, zoom)) {
      const [lon, lat] = f.geometry.coordinates;
      const p = f.properties as { cluster?: boolean; cluster_id?: number; point_count?: number; key?: string };
      if (p.cluster) bubbles.push({ id: p.cluster_id!, lat, lon, count: p.point_count! });
      else if (p.key) singles.push(p.key);
    }
    return { bubbles, singles };
  }

  private onSettle(): void { this.update(); }

  // A flyTo (search pick, locate, the out-of-area jump) zooms step by
  // step without a `zoomanim`: redraw on each step so the bubbles follow
  // the map instead of hanging where they were until it lands. Leaflet's
  // own zoom animation is left to onZoomAnim.
  private onZoom(): void {
    if (!(this._map as unknown as { _animatingZoom?: boolean })?._animatingZoom) this.update(false);
  }

  // Current view: work out the bubbles, hand over the lone places (not on
  // every step of a flight), paint.
  update(handOver = true): void {
    const map = this._map;
    if (!map || !this.canvas || !this.ctx) return;
    cancelAnimationFrame(this.frame);
    const size = map.getSize();
    const zoom = Math.round(map.getZoom());
    const { bubbles, singles } = this.query(zoom, map.getBounds().pad(PAD));
    if (handOver) this.onSingles(singles);

    // Cover the view plus PAD each side; place the canvas at that corner.
    this.origin = L.point(-size.x * PAD, -size.y * PAD).round();
    const w = Math.round(size.x * (1 + 2 * PAD));
    const h = Math.round(size.y * (1 + 2 * PAD));
    const dpr = Math.min(window.devicePixelRatio || 1, MAX_DPR);
    this.dpr = dpr;
    if (this.canvas.width !== Math.round(w * this.dpr) || this.canvas.height !== Math.round(h * this.dpr)) {
      this.canvas.width = Math.round(w * this.dpr);
      this.canvas.height = Math.round(h * this.dpr);
      this.canvas.style.width = `${w}px`;
      this.canvas.style.height = `${h}px`;
    }
    L.DomUtil.setPosition(this.canvas, map.containerPointToLayerPoint(this.origin));
    // Not on every step of a flight: reading styles makes the page work them out.
    if (handOver || look.dpr !== dpr) this.readTheme();

    this.shown = bubbles.map((b) => {
      const p = map.latLngToContainerPoint([b.lat, b.lon]);
      return { ...b, x: p.x, y: p.y };
    });
    // Only over bubbles: closer in, the map's own markers draw them.
    this.onTopShown = zoom > this.maxZoom ? [] : this.onTop.map((o) => map.latLngToContainerPoint([o.lat, o.lon]));
    this.paint(this.shown.map((b) => ({ count: b.count, x: b.x, y: b.y })), this.onTopShown);
  }

  private readTheme(): void {
    const root = getComputedStyle(document.documentElement);
    const green = root.getPropertyValue('--color-primary').trim() || '#33AA44';
    const ink = root.getPropertyValue('--color-primary-ink').trim() || '#1c2027';
    const font = `700 13px ${getComputedStyle(this._map!.getContainer()).fontFamily || 'sans-serif'}`;
    if (look.dpr !== this.dpr || look.green !== green || look.ink !== ink || look.font !== font) sprites.clear();
    look = { dpr: this.dpr, green, ink, font };
  }

  // One bubble drawn once: soft shadow, a ring of the same green at a
  // quarter strength, the disc, the number. On the map it is a single copy.
  // Its shadow is the slow part, so the others start from the empty one ('').
  private spriteFor(text: string): HTMLCanvasElement {
    const made = sprites.get(text);
    if (made) return made;
    const r = DISC + HALO;
    const s = (r + SHADOW) * 2;
    const c = document.createElement('canvas');
    c.width = c.height = Math.ceil(s * this.dpr);
    const g = c.getContext('2d')!;
    sprites.set(text, c);
    if (text) {
      g.drawImage(this.spriteFor(''), 0, 0);
      g.scale(this.dpr, this.dpr);
      g.font = look.font;
      g.fillStyle = look.ink;
      g.textAlign = 'center';
      g.textBaseline = 'middle';
      g.fillText(text, s / 2, s / 2 + 0.5);
      return c;
    }
    g.scale(this.dpr, this.dpr);
    g.shadowColor = 'rgb(0 0 0 / 0.4)';
    g.shadowBlur = 8;
    g.shadowOffsetY = 2;
    g.fillStyle = look.green;
    g.globalAlpha = 0.25;
    g.beginPath(); g.arc(s / 2, s / 2, r, 0, Math.PI * 2); g.fill();
    g.globalAlpha = 1;
    g.shadowColor = 'transparent';
    g.beginPath(); g.arc(s / 2, s / 2, DISC, 0, Math.PI * 2); g.fill();
    return c;
  }

  // Bubbles, then the places on top, at container points.
  private paint(items: Array<{ count: number; x: number; y: number }>, tops: Point[] = []): void {
    const ctx = this.ctx!;
    const canvas = this.canvas!;
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    if (items.length === 0 && tops.length === 0) return;
    ctx.setTransform(this.dpr, 0, 0, this.dpr, -this.origin.x * this.dpr, -this.origin.y * this.dpr);
    for (const b of items) {
      const sprite = this.spriteFor(label(b.count));
      const s = sprite.width / this.dpr;
      ctx.drawImage(sprite, b.x - s / 2, b.y - s / 2, s, s);
    }
    if (this.drawOnTop) for (const p of tops) this.drawOnTop(ctx, p.x, p.y);
  }

  // A zoom is starting: move (and with `animate`, fly) the bubbles over
  // Leaflet's animation, then `moveend` paints the new ones.
  private onZoomAnim(e: L.ZoomAnimEvent): void {
    const map = this._map;
    if (!map || !this.ctx) return;
    cancelAnimationFrame(this.frame);
    const to = (lat: number, lon: number) =>
      map.layerPointToContainerPoint((map as unknown as {
        _latLngToNewLayerPoint(ll: L.LatLngExpression, z: number, c: L.LatLng): L.Point;
      })._latLngToNewLayerPoint([lat, lon], e.zoom, e.center));
    const from = Math.round(map.getZoom());
    const target = Math.round(e.zoom);
    let flights: Flight[];

    if (!this.animate || target === from || target > this.maxZoom || from > this.maxZoom) {
      // Ride along with the map at their own size.
      flights = this.shown.map((b) => ({ count: b.count, from: L.point(b.x, b.y), to: to(b.lat, b.lon) }));
    } else {
      const size = map.getSize();
      const c = map.project(e.center, e.zoom);
      const bounds = L.latLngBounds(
        map.unproject(c.subtract(size.divideBy(2)), e.zoom),
        map.unproject(c.add(size.divideBy(2)), e.zoom),
      ).pad(PAD);
      const next = this.query(target, bounds).bubbles.map((b) => ({ ...b, end: to(b.lat, b.lon) }));
      const old = this.shown.map((b) => ({ ...b, end: to(b.lat, b.lon) }));
      const nearest = <T extends { end: L.Point }>(p: L.Point, list: T[]) => {
        let best: T | null = null;
        let d = Infinity;
        for (const q of list) {
          const dq = p.distanceTo(q.end);
          if (dq < d) { d = dq; best = q; }
        }
        return best;
      };
      if (target > from) {
        // Splitting: each new bubble flies out of the one it came from.
        flights = next.map((b) => {
          const parent = nearest(b.end, old);
          return { count: b.count, from: parent ? L.point(parent.x, parent.y) : b.end, to: b.end };
        });
      } else {
        // Merging: each bubble flies into the one it joins.
        flights = old.map((b) => {
          const into = nearest(b.end, next);
          return { count: b.count, from: L.point(b.x, b.y), to: into ? into.end : b.end };
        });
      }
    }

    // The places on top ride along with the map.
    const tops = target > this.maxZoom ? [] : this.onTop.map((o) => ({
      from: map.latLngToContainerPoint([o.lat, o.lon]), to: to(o.lat, o.lon),
    }));
    // The map can't be dragged meanwhile: only what is in view is painted.
    const view = map.getSize();
    const inView = (p: Point) => {
      const r = DISC + HALO + SHADOW;
      return p.x > -r && p.y > -r && p.x < view.x + r && p.y < view.y + r;
    };
    const start = performance.now();
    const step = (now: number) => {
      const k = Math.min(1, (now - start) / ZOOM_MS);
      const t = ease(k);
      this.paint(flights.map((f) => ({
        count: f.count,
        x: f.from.x + (f.to.x - f.from.x) * t,
        y: f.from.y + (f.to.y - f.from.y) * t,
      })).filter(inView), tops.map((f) => ({ x: f.from.x + (f.to.x - f.from.x) * t, y: f.from.y + (f.to.y - f.from.y) * t })));
      if (k < 1) this.frame = requestAnimationFrame(step);
    };
    this.frame = requestAnimationFrame(step);
  }

  private hit(ev: MouseEvent): Drawn | null {
    const map = this._map;
    if (!map || this.shown.length === 0) return null;
    const p = map.mouseEventToContainerPoint(ev);
    // A tap on a place drawn on top belongs to its marker.
    if (this.onTopShown.some((o) => Math.hypot(o.x - p.x, o.y - p.y) <= this.onTopHit)) return null;
    let best: Drawn | null = null;
    let d = DISC + HALO;
    for (const b of this.shown) {
      const db = Math.hypot(b.x - p.x, b.y - p.y);
      if (db <= d) { d = db; best = b; }
    }
    return best;
  }

  // A tap on a bubble zooms in until it splits, like the old layer. The
  // event stops here so the map doesn't also take it as a tap on empty
  // map (which closes the open panel) or zoom again on a double tap.
  private onClick = (ev: MouseEvent) => {
    const map = this._map;
    const b = this.hit(ev);
    if (!map || !b) return;
    ev.stopPropagation();
    ev.preventDefault();
    // A drag that started on a bubble isn't a tap.
    if ((map.dragging as unknown as { moved?: () => boolean } | undefined)?.moved?.()) return;
    const zoom = Math.min(this.index.getClusterExpansionZoom(b.id), this.maxZoom + 1);
    map.setView([b.lat, b.lon], zoom);
  };

  private onDblClick = (ev: MouseEvent) => {
    if (this.hit(ev)) { ev.stopPropagation(); ev.preventDefault(); }
  };

  private onMove = (ev: MouseEvent) => {
    const box = this._map?.getContainer();
    if (box) box.style.cursor = this.hit(ev) ? 'pointer' : '';
  };
}
