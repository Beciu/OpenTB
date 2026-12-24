// Settings saved by an earlier version, brought up to date (store.ts).
//
// v1: the language follows the device by default. Before, English was the
// default, so a stored 'en' can't be told from a choice: it goes back to
// following the device (an English device keeps English). A stored 'ro' was
// always picked, so it stays.
//
// v2: the smooth vehicle movement, on or off until then, has three
// choices. On becomes the new default, along the route; off stays off.

import type { VehicleMotion } from './vehicleMotion';

type Saved = { language?: string; vehicleGlide?: boolean; vehicleMotion?: VehicleMotion };

export const SETTINGS_VERSION = 2;

export function migrateSettings<T extends Saved>(persisted: T | null | undefined, from: number): Omit<T, 'vehicleGlide'> & Saved {
  const { vehicleGlide, ...s } = (persisted ?? {}) as T;
  const out = s as Omit<T, 'vehicleGlide'> & Saved;
  if (from < 1 && out.language === 'en') out.language = 'system';
  if (from < 2) out.vehicleMotion = vehicleGlide === false ? 'off' : 'route';
  return out;
}
