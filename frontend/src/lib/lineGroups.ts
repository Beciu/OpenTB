// Split lines (M5): the data keeps one route per branch (M5_RD, M5_VI),
// so alerts, bells and info.stb names work per branch, but riders see a
// single line. The backend marks each branch with its `group`; these
// helpers fold the branches back into that one line for the screens.

import type { ArrivalLine, Route, UpcomingEntry } from '../types';

/** The Lines tab's list: a split line's branches become one entry. */
export function oneEntryPerLine(routes: Route[]): Route[] {
  const out: Route[] = [];
  const wholes = new Map<string, Route>();
  for (const r of routes) {
    const g = r.group;
    if (!g) { out.push(r); continue; }
    const member = { route_id: r.route_id, terminus: g.terminus ?? r.route_short_name };
    const whole = wholes.get(g.id);
    if (whole) { whole.group!.members!.push(member); continue; }
    const made: Route = {
      ...r,
      route_id: g.id,
      route_short_name: g.name,
      group: { id: g.id, name: g.name, hub: g.hub, hub_direction: g.hub_direction, members: [member] },
    };
    wholes.set(g.id, made);
    out.push(made);
  }
  for (const w of wholes.values()) {
    const termini = w.group!.members!.map((m) => m.terminus).sort((a, b) => a.localeCompare(b));
    w.route_long_name = `${w.group!.hub} - ${termini.join(' / ')}`;
  }
  return out;
}

const when = (u: UpcomingEntry) => u.arriving_unix ?? (u.arriving_time == null ? Infinity : u.arriving_time);

/**
 * A stop's lines as riders see them. A split line's trains towards its
 * hub (M5 → Eroilor 2) all go one way, so they share one block, in time
 * order. Away from the hub each branch keeps its own block, named by
 * the line ("M5") with its terminus as the direction.
 */
export function groupArrivalLines(lines: ArrivalLine[]): ArrivalLine[] {
  const out: ArrivalLine[] = [];
  const toHub = new Map<string, ArrivalLine>();
  for (const L of lines) {
    const g = L.group;
    if (!g) { out.push(L); continue; }
    if (L.direction !== g.hub_direction) {
      out.push({ ...L, name: g.name, direction_name: g.terminus ?? L.direction_name });
      continue;
    }
    const merged = toHub.get(g.id);
    if (merged) {
      merged.vehicles_upcoming = [...merged.vehicles_upcoming, ...L.vehicles_upcoming].sort((a, b) => when(a) - when(b));
      continue;
    }
    const made: ArrivalLine = { ...L, id: g.id, name: g.name, direction_name: g.hub, vehicles_upcoming: [...L.vehicles_upcoming] };
    toHub.set(g.id, made);
    out.push(made);
  }
  return out;
}

/** Where a stop panel's line block leads: the line page, in its direction. */
export function lineHref(L: ArrivalLine): string {
  const g = L.group;
  if (g) {
    const dir = L.direction === g.hub_direction ? 'hub' : `to-${L.id}`;
    return `/lines/${encodeURIComponent(g.id)}?dir=${encodeURIComponent(dir)}`;
  }
  const dir = L.direction === 0 ? 'tour' : L.direction === 1 ? 'retour' : null;
  return `/lines/${encodeURIComponent(L.id)}${dir ? `?dir=${dir}` : ''}`;
}
