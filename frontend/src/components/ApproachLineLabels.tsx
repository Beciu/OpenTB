// Line numbers written on the coloured approach paths themselves
// (StopApproachPolylines): white text outlined in the line's own shade,
// turned to run along the stripe, so it reads as part of the line. Laid
// out in screen pixels and redone on every zoom:
//   - starting near the stop and repeating every SPACING_PX back towards
//     the vehicles, each line at its own offset so lines sharing a street
//     take turns;
//   - on the line's own stripe where streets are shared;
//   - like the stop names, a number that would overlap a vehicle, its
//     number, the stop or another number is left out until zooming in
//     makes room.

import { useEffect, useRef } from 'react';
import L from 'leaflet';
import { useMap } from 'react-leaflet';
import type { RouteShapeResponse } from '../types';
import type { ApproachingVehicle } from './ApproachingVehiclesLayer';
import { STRIPE_SPACING, layApproach } from './StopApproachPolylines';
import { asShown } from './vehicleDrive';

const PANE = 'opentb-line-labels';
const SPACING_PX = 220;
const FIRST_PX = 50;
const STAGGER_PX = 60;
const CHAR_W = 7;
const TEXT_H = 13;

type Box = { x: number; y: number; hw: number; hh: number };
const overlaps = (a: Box, b: Box, pad = 3) =>
  Math.abs(a.x - b.x) < a.hw + b.hw + pad && Math.abs(a.y - b.y) < a.hh + b.hh + pad;

export function ApproachLineLabels({ stop, vehicles, getShape, shapesVersion }: {
  stop: { lat: number; lon: number } | null;
  vehicles: ApproachingVehicle[];
  getShape: (routeId: string) => RouteShapeResponse | null;
  shapesVersion: number;
}) {
  const map = useMap();
  const groupRef = useRef<L.LayerGroup | null>(null);
  if (!map.getPane(PANE)) {
    // Above the paths (350) and stop circles (400), under the vehicles.
    const pane = map.createPane(PANE);
    pane.style.zIndex = '450';
    pane.style.pointerEvents = 'none';
  }

  useEffect(() => {
    const clear = () => {
      if (groupRef.current) { map.removeLayer(groupRef.current); groupRef.current = null; }
    };
    if (!stop || vehicles.length === 0) { clear(); return; }
    const laid = layApproach(stop, vehicles.map((v) => asShown(map, v)), getShape);

    const draw = () => {
      clear();
      const zoom = map.getZoom();
      const px = (lat: number, lon: number) => map.project([lat, lon], zoom);
      const s = px(stop.lat, stop.lon);
      // What a number must not cover: the stop, each sprite and the
      // number badge above it.
      const blocked: Box[] = [{ x: s.x, y: s.y, hw: 16, hh: 16 }];
      for (const v of vehicles) {
        const p = px(v.lat, v.lon);
        blocked.push({ x: p.x, y: p.y - 10, hw: 26, hh: 13 }, { x: p.x, y: p.y - 33, hw: 16, hh: 9 });
      }
      const group = L.layerGroup();

      laid.forEach((r, i) => {
        if (!r.routeName) return;
        // On-screen points of this stripe (sideways offset included),
        // from the stop back towards the vehicles.
        const pts = r.points.map(([lat, lon], k) => {
          const p = px(lat, lon);
          const o = r.slots[k] * STRIPE_SPACING;
          return { x: p.x + r.normals[k][0] * o, y: p.y - r.normals[k][1] * o };
        }).reverse();
        const cum = [0];
        for (let k = 1; k < pts.length; k++) cum.push(cum[k - 1] + Math.hypot(pts[k].x - pts[k - 1].x, pts[k].y - pts[k - 1].y));
        const total = cum[cum.length - 1];
        const hw = (r.routeName.length * CHAR_W) / 2 + 3;
        if (total < hw * 2 + 20) return;

        for (let d = FIRST_PX + ((i * STAGGER_PX) % SPACING_PX); d < total - hw; d += SPACING_PX) {
          let k = 1;
          while (k < cum.length - 1 && cum[k] < d) k++;
          const a = pts[k - 1], b = pts[k];
          const t = (d - cum[k - 1]) / (cum[k] - cum[k - 1] || 1);
          const at = { x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t };
          // Along the stripe, kept upright.
          let deg = (Math.atan2(b.y - a.y, b.x - a.x) * 180) / Math.PI;
          if (deg > 90) deg -= 180;
          if (deg < -90) deg += 180;
          // The turned text's bounding box.
          const rad = (deg * Math.PI) / 180;
          const box: Box = {
            x: at.x, y: at.y,
            hw: Math.abs(Math.cos(rad)) * hw + Math.abs(Math.sin(rad)) * (TEXT_H / 2),
            hh: Math.abs(Math.sin(rad)) * hw + Math.abs(Math.cos(rad)) * (TEXT_H / 2),
          };
          if (blocked.some((o) => overlaps(box, o))) continue;
          blocked.push(box);
          L.marker(map.unproject([at.x, at.y], zoom), {
            pane: PANE,
            interactive: false,
            keyboard: false,
            icon: L.divIcon({
              className: 'opentb-line-badge-marker',
              html: `<div class="opentb-line-text" style="--line:${r.color};transform:translate(-50%,-50%) rotate(${deg.toFixed(1)}deg)">${escapeHtml(r.routeName)}</div>`,
              iconSize: [0, 0],
              iconAnchor: [0, 0],
            }),
          }).addTo(group);
        }
      });
      group.addTo(map);
      groupRef.current = group;
    };
    draw();
    map.on('zoomend', draw);
    return () => { map.off('zoomend', draw); clear(); };
  }, [stop, vehicles, getShape, shapesVersion, map]);

  return null;
}

const escapeHtml = (s: string) => s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
