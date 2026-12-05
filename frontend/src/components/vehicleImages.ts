// Vehicle imagery and marker sizing. Images live in
// frontend/public/vehicles/; per-image render-size adjustments live
// in frontend/public/image-scaling.json.
//
// Sprite filenames follow the API's naming, lowercased with spaces
// turned into hyphens, so no lookup table is kept here:
//   model "V3A-93 PPC"            → v3a-93-ppc.png
//   model + fleet "Bucur LF" #401 → bucur-lf-401.gif (one-off livery)
//   class "tram"                  → tram.gif (no model known)
// Any image format works; the extension is ignored when matching.
//
// Sprites are drawn at different pixel scales, and trams/trolleybuses
// carry a pantograph or poles on top. Every size here is therefore
// expressed as the height of the vehicle *body* (roof to wheels, as
// measured by the build plugin), so all vehicles render equally tall.

import sprites from 'virtual:vehicle-sprites';
import type { VehicleClass } from '../types';
import { imageScale } from '../lib/imageScaling';

// Body height of a map marker, in screen pixels, scaled by the per-image
// override from image-scaling.json. A selected vehicle keeps its size:
// 1.4 times a long tram (an Imperio is 157 px wide) covered whole streets
// and the stops on them. The gold halo and being drawn on top mark it.
export const MARKER_BODY_PX = 14;

type Sprite = { url: string; w: number; h: number; bodyTop: number; bodyHeight: number };

// Rendered box of a sprite. The anchor is the centre of the body, so a
// marker sits on the vehicle's position regardless of poles above it.
export type SpriteBox = { w: number; h: number; anchorX: number; anchorY: number };

// Shape of the inline SVG drawn when no sprite matches (viewBox 32×22).
const INLINE_GLYPH: Sprite = { url: '', w: 32, h: 22, bodyTop: 0, bodyHeight: 22 };

function spriteName(s: string): string {
  return s.trim().toLowerCase().replace(/\s+/g, '-');
}

function sprite(name: string): Sprite | null {
  return Object.hasOwn(sprites, name) ? sprites[name] : null;
}

function modelSprite(model: string | null | undefined, fleet?: string | null): Sprite | null {
  if (!model) return null;
  const name = spriteName(model);
  return (fleet ? sprite(`${name}-${spriteName(fleet)}`) : null) ?? sprite(name);
}

function classSprite(cls: VehicleClass | null | undefined): Sprite | null {
  return cls ? sprite(cls) : null;
}

export function modelImage(model: string | null | undefined, fleet?: string | null): string | null {
  return modelSprite(model, fleet)?.url ?? null;
}

export function classImage(cls: VehicleClass | null | undefined): string | null {
  return classSprite(cls)?.url ?? null;
}

// Box for the sprite of a vehicle whose body should render `bodyPx` tall.
export function spriteBox(
  model: string | null | undefined,
  cls: VehicleClass | null | undefined,
  bodyPx: number,
  fleet?: string | null,
): SpriteBox {
  const found = modelSprite(model, fleet) ?? classSprite(cls);
  const s = found ?? INLINE_GLYPH;
  const scale = (bodyPx / s.bodyHeight) * (found ? imageScale(found.url) : 1);
  const w = s.w * scale;
  return {
    w: Math.round(w),
    h: Math.round(s.h * scale),
    anchorX: Math.round(w / 2),
    anchorY: Math.round((s.bodyTop + s.bodyHeight / 2) * scale),
  };
}

// Map-marker box. Width follows the sprite, so long trams are long.
export function markerSize(
  model: string | null | undefined,
  cls: VehicleClass | null | undefined,
  fleet?: string | null,
): SpriteBox {
  return spriteBox(model, cls, MARKER_BODY_PX, fleet);
}

// Smallest box that fits every sprite at `bodyPx`, so a list can give
// each row an identical slot and line the vehicles up by their wheels.
export function spriteSlot(bodyPx: number): { w: number; h: number } {
  let w = 0;
  let h = 0;
  for (const s of [...Object.values(sprites), INLINE_GLYPH]) {
    w = Math.max(w, (s.w / s.bodyHeight) * bodyPx);
    h = Math.max(h, (s.h / s.bodyHeight) * bodyPx);
  }
  return { w: Math.ceil(w), h: Math.ceil(h) };
}
