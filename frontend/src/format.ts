// Human ETA from seconds-from-now. Rolls over to hours past 60 min so a
// 75-minute arrival reads "1h 15m" instead of "75 min".
//   null / invalid / past → "-"
//   < 30 s                 → "Now"
//   < 60 min               → "12 min" (one less than the rounded wait, so 1 → 0)
//   ≥ 60 min               → "1h 15m" / "2h"
export function formatEta(seconds: number | null | undefined, _opts?: { compact?: boolean }): string {
  if (seconds == null || !Number.isFinite(seconds) || seconds < 0) return '-';
  if (seconds < 30) return 'Now';
  const totalMins = etaMinutes(seconds);
  if (totalMins < 60) return `${totalMins} min`;
  const h = Math.floor(totalMins / 60);
  const m = totalMins % 60;
  return m === 0 ? `${h}h` : `${h}h ${m}m`;
}

// Minutes shown for a wait: the rounded wait less one (the user's choice:
// a vehicle a minute out shows "0 min"; under 30 s stays "Now").
export const etaMinutes = (seconds: number): number => Math.max(0, Math.round(seconds / 60) - 1);

export function formatDistance(d: number | undefined | null): string {
  if (d == null || !Number.isFinite(d)) return '';
  if (d < 1000) return `${Math.round(d)} m`;
  return `${(d / 1000).toFixed(1)} km`;
}

export function formatRelativeDate(ms: number | undefined, locale?: string): string {
  if (!ms) return '';
  return new Date(ms).toLocaleString(locale, {
    year: 'numeric',
    month: 'long',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
}
