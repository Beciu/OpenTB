// Per-image rendered-size scaling, sourced from /image-scaling.json
// (served from public/). The JSON is a flat map of relative paths to
// percentage scale factors:
//
//   {
//     "vehicles/v3a-93m.png": 267  // render at 267% of the default size
//   }
//
// Designed as a generic dial: vehicles are the first consumer but any
// future image-based feature can look up its own size factor here by
// the file's path. Missing entries and malformed values fall back to
// 100% (the consuming feature's default), so dropping an unrelated
// image into public/ without touching this file is safe.
//
// Loaded once at app boot via `loadImageScaling()` before React mounts
// — see main.tsx. After that, `imageScale()` is a synchronous lookup.

let scale: Record<string, number> = {};

export async function loadImageScaling(): Promise<void> {
  try {
    const res = await fetch('/image-scaling.json', { cache: 'no-store' });
    if (!res.ok) return;
    const data = await res.json();
    if (!data || typeof data !== 'object' || Array.isArray(data)) return;
    // Strict validation — silently drop anything that isn't a finite
    // positive number under a string key. A malformed config should
    // degrade to "no overrides" rather than crash the app.
    const out: Record<string, number> = {};
    for (const [k, v] of Object.entries(data)) {
      if (typeof k === 'string' && typeof v === 'number' && Number.isFinite(v) && v > 0) {
        out[k] = v;
      }
    }
    scale = out;
  } catch {
    /* keep default empty map; callers will see 1.0 multiplier */
  }
}

// Returns a multiplier (1.0 = default, 2.67 = 267% etc.) for the
// image at the given path relative to public/. Leading slash is
// tolerated so callers can pass URL-style paths directly.
export function imageScale(relPath: string): number {
  const key = relPath.startsWith('/') ? relPath.slice(1) : relPath;
  const v = scale[key];
  return typeof v === 'number' && v > 0 ? v / 100 : 1;
}
