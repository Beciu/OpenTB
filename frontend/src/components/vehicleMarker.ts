// Shared Leaflet-marker helpers for rendering live vehicles. Same
// presentation across pages — the route detail page builds full
// L.marker objects with selection state and tooltips, while the
// catalog map's approaching-vehicles overlay uses these to render
// "vehicles heading to the selected stop" with identical visuals.
//
// Per-marker DOM (L.divIcon, not L.canvas) so each marker only
// captures clicks on its own bounding box — clicks on empty space
// pass through to layers below (e.g. the stops' canvas).

import { classImage, markerSize, modelImage } from './vehicleImages';
import type { VehicleClass } from '../types';

// HTML for a single vehicle's Leaflet divIcon. Prefers the
// model-specific photo, falls back to a per-class generic SVG, then
// to an inline silhouette if neither image is reachable. `selected`
// adds a gold halo + uses the size multiplier from
// `markerSize`. `mirrored` flips the image horizontally so the vehicle
// faces its direction of travel (see lib/facing).
export type LineLabel = { text: string; color: string };

// The line number badge above a sprite (`label`), in the line's colour.
// It hangs outside the icon box, so the anchor and click area stay the
// sprite's own.
export function lineBadgeHtml(label: LineLabel): string {
  const text = label.text.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
  return `<span class="opentb-line-badge" style="background:${label.color}">${text}</span>`;
}

export function vehicleIconHtml(
  model: string,
  cls: VehicleClass,
  selected: boolean,
  mirrored: boolean,
  fleet?: string,
  label?: LineLabel | null,
): string {
  const body = spriteHtml(model, cls, selected, mirrored, fleet);
  if (!label) return body;
  const { w: W, h: H } = markerSize(model, cls, selected, fleet);
  return `
    <div style="position:relative;width:${W}px;height:${H}px">
      ${body}
      <div style="position:absolute;left:50%;bottom:calc(100% + 1px);transform:translateX(-50%)">${lineBadgeHtml(label)}</div>
    </div>
  `;
}

function spriteHtml(
  model: string,
  cls: VehicleClass,
  selected: boolean,
  mirrored: boolean,
  fleet?: string,
): string {
  const url = modelImage(model, fleet) ?? classImage(cls);
  const { w: W, h: H } = markerSize(model, cls, selected, fleet);
  const flip = mirrored ? 'transform: scaleX(-1);' : '';

  // No CSS filter (drop-shadow) here: Firefox and Chrome draw a filtered
  // element only as far as it was on screen when painted, and keep that
  // while the map is dragged, so a long tram that was half off-screen
  // stayed cut in half when dragged back in. The selected vehicle gets a
  // gold halo drawn behind it instead.
  if (url) {
    const img = `<img src="${url}" alt="" draggable="false"
           style="width:${W}px;height:${H}px;object-fit:contain;display:block;${flip}"/>`;
    if (!selected) return img;
    return `
      <div style="position:relative;width:${W}px;height:${H}px">
        <div style="position:absolute;inset:-3px -4px;border-radius:8px;background:rgba(244,180,58,0.35);box-shadow:0 0 0 2px rgba(244,180,58,0.95),0 1px 4px rgba(0,0,0,0.5)"></div>
        <div style="position:relative">${img}</div>
      </div>
    `;
  }

  const fill = selected ? '#F4B43A' : '#E66D4D';
  const ink = '#1c2027';
  return `
    <svg width="${W}" height="${H}" viewBox="0 0 32 22" xmlns="http://www.w3.org/2000/svg"
         style="${flip}">
      <rect x="1.5" y="3" width="29" height="14" rx="3" fill="${fill}" stroke="${ink}" stroke-width="1.5"/>
      <rect x="4"  y="6" width="6" height="4" rx="0.6" fill="${ink}"/>
      <rect x="13" y="6" width="6" height="4" rx="0.6" fill="${ink}"/>
      <rect x="22" y="6" width="6" height="4" rx="0.6" fill="${ink}"/>
      <circle cx="8"  cy="18" r="2" fill="${ink}"/>
      <circle cx="24" cy="18" r="2" fill="${ink}"/>
    </svg>
  `;
}
