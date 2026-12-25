import type { Stop, VehicleClass } from '../types';

// Stop search for the map: forgiving about diacritics, abbreviations and
// typos, and completes the word still being typed.
//
// A station is every stop sharing a name within walking distance: Piata
// Unirii is seven stops on seven streets, one per direction and vehicle
// type. The same name further away is another station — "Magazin" or
// "Garii" exist in a dozen Ilfov villages.

// Stops with the same name further apart than this are different places.
const STATION_RADIUS_M = 800;
const MAX_RESULTS = 8;

export type Station = {
  key: string;
  name: string;
  // Street or place after the stop's comma in stop_desc ("Bd. Unirii,
  // Bucuresti" → "Bucuresti"); '' when the stops don't say.
  locality: string;
  // The street most of its stops are on.
  street: string;
  classes: VehicleClass[];
  // Metro lines calling at any of its stops, sorted.
  metroLines: string[];
  stops: Stop[];
  bounds: [[number, number], [number, number]];
  tokens: string[];
  compact: string;
  inCity: boolean;
  // Every bus stop of the station is served only by regional lines.
  regionalBus: boolean;
};

export type StationMatch = {
  station: Station;
  score: number;
  // Every word matched as typed (or as the start of a word). False when
  // at least one word only matched after correcting a typo.
  exact: boolean;
  // Name words that matched something in the query, for highlighting.
  matchedWords: Set<number>;
};

// ---- normalising ----------------------------------------------------------

// Spellings folded to one form on both sides of a match, so "Bulevardul"
// finds "Bd." and "sos" finds "Soseaua".
const ABBREV: Record<string, string> = {
  bulevardul: 'bd', bulevard: 'bd', bdul: 'bd', blvd: 'bd',
  strada: 'str',
  soseaua: 'sos', sosea: 'sos',
  pta: 'piata',
  cal: 'calea',
  spl: 'splaiul', splai: 'splaiul',
  intrarea: 'intr',
  sfantul: 'sf', sfanta: 'sf', sfintii: 'sf', sfintilor: 'sf', sfinti: 'sf',
  doctor: 'dr',
  general: 'gen',
  numarul: 'nr', numar: 'nr',
  capitan: 'cap',
  locotenent: 'lt',
  soldat: 'sold',
  profesor: 'prof',
};
const LONG_FORMS = Object.keys(ABBREV);

// Lower case without diacritics (ș and ş, ț and ţ alike), split on
// anything that isn't a letter or digit. Runs of single letters are
// initials and join up: "C.F.R." and "cfr" both give "cfr".
export function normalise(text: string): string[] {
  // NFD splits ă, â, î, ș, ț (and the cedilla ş, ţ) into a base letter
  // plus a combining mark; dropping the marks (U+0300 to U+036F) leaves
  // the plain letter.
  const plain = text.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
  const out: string[] = [];
  let initials = '';
  for (const w of plain.split(/[^a-z0-9]+/)) {
    if (!w) continue;
    if (w.length === 1 && w >= 'a' && w <= 'z') { initials += w; continue; }
    if (initials) { out.push(initials); initials = ''; }
    out.push(ABBREV[w] ?? w);
  }
  if (initials) out.push(initials);
  return out;
}

// ---- stations -------------------------------------------------------------

function metres(a: Stop, b: Stop): number {
  const k = Math.PI / 180;
  const x = (b.stop_lon - a.stop_lon) * k * Math.cos(((a.stop_lat + b.stop_lat) / 2) * k);
  const y = (b.stop_lat - a.stop_lat) * k;
  return Math.hypot(x, y) * 6_371_000;
}

function mostCommon(values: string[]): string {
  const counts = new Map<string, number>();
  for (const v of values) if (v) counts.set(v, (counts.get(v) ?? 0) + 1);
  let best = '';
  let n = 0;
  for (const [v, c] of counts) if (c > n) { best = v; n = c; }
  return best;
}

export function streetOf(stop: Stop): string {
  const d = stop.stop_desc?.trim() ?? '';
  const i = d.lastIndexOf(',');
  return (i >= 0 ? d.slice(0, i) : d).trim();
}

function localityOf(stop: Stop): string {
  const d = stop.stop_desc?.trim() ?? '';
  const i = d.lastIndexOf(',');
  return i >= 0 ? d.slice(i + 1).trim() : '';
}

const CLASS_ORDER: VehicleClass[] = ['metro', 'rail', 'tram', 'trolleybus', 'bus'];

// The map page and its search both ask, for the same list of stops: about
// a tenth of a second of work on a phone, so it is done once and only when
// the first of them needs it.
const built = new WeakMap<Stop[], Station[]>();
export function stationsOf(stops: Stop[]): Station[] {
  let s = built.get(stops);
  if (!s) built.set(stops, (s = buildStations(stops)));
  return s;
}

function buildStations(stops: Stop[]): Station[] {
  const byName = new Map<string, Stop[]>();
  for (const s of stops) {
    // Metro entrances and lifts ("Lift Piața Romană (A)") aren't places
    // a vehicle stops.
    if (s.location_type === '2') continue;
    const key = normalise(s.stop_name).join(' ');
    if (!key) continue;
    const list = byName.get(key);
    if (list) list.push(s); else byName.set(key, [s]);
  }

  const stations: Station[] = [];
  for (const [nameKey, group] of byName) {
    // Single-link clusters: a stop joins every cluster it is near.
    const clusters: Stop[][] = [];
    for (const s of group) {
      const near = clusters.filter((c) => c.some((o) => metres(o, s) <= STATION_RADIUS_M));
      if (near.length === 0) { clusters.push([s]); continue; }
      const merged = near.flat().concat(s);
      for (const c of near) clusters.splice(clusters.indexOf(c), 1);
      clusters.push(merged);
    }
    for (const members of clusters) {
      // A metro station is listed once with its platforms as children;
      // the parent alone stands for them (arrivals fan out to them).
      const ids = new Set(members.map((m) => m.stop_id));
      const shown = members.filter((m) => !(m.parent_station && ids.has(m.parent_station)));
      shown.sort((a, b) => streetOf(a).localeCompare(streetOf(b)) || a.stop_id.localeCompare(b.stop_id));
      // Prefer the spelling with diacritics when the feed has both.
      const name = [...members.map((m) => m.stop_name)]
        .sort((a, b) => (b.normalize('NFD').length - b.length) - (a.normalize('NFD').length - a.length))[0];
      const classes = CLASS_ORDER.filter((c) => members.some((m) => m.classes?.includes(c)));
      const lats = members.map((m) => m.stop_lat);
      const lons = members.map((m) => m.stop_lon);
      const tokens = normalise(name);
      stations.push({
        key: `${nameKey}|${shown[0].stop_id}`,
        name,
        locality: mostCommon(members.map(localityOf)),
        street: mostCommon(shown.map(streetOf)),
        classes,
        metroLines: [...new Set(members.flatMap((m) => m.metro_lines ?? []))].sort(),
        stops: shown,
        bounds: [[Math.min(...lats), Math.min(...lons)], [Math.max(...lats), Math.max(...lons)]],
        tokens,
        compact: tokens.join(''),
        inCity: classes.includes('metro') || normalise(mostCommon(members.map(localityOf))).join(' ') === 'bucuresti',
        regionalBus: members.some((m) => m.classes?.includes('bus'))
          && members.every((m) => !m.classes?.includes('bus') || m.regional_bus_only === true),
      });
    }
  }
  return stations;
}

// ---- matching -------------------------------------------------------------

// Optimal string alignment distance (Levenshtein plus swapped
// neighbours), giving up once it can only exceed `max`.
export function editDistance(a: string, b: string, max: number): number {
  if (Math.abs(a.length - b.length) > max) return max + 1;
  let prev2: number[] = new Array(b.length + 1).fill(0);
  let prev: number[] = Array.from({ length: b.length + 1 }, (_, j) => j);
  let cur: number[] = new Array(b.length + 1).fill(0);
  for (let i = 1; i <= a.length; i++) {
    cur[0] = i;
    let rowMin = i;
    for (let j = 1; j <= b.length; j++) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      let v = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + cost);
      if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) v = Math.min(v, prev2[j - 2] + 1);
      cur[j] = v;
      if (v < rowMin) rowMin = v;
    }
    if (rowMin > max) return max + 1;
    [prev2, prev, cur] = [prev, cur, prev2];
  }
  return prev[b.length];
}

// Typos forgiven per word: none in short words or numbers ("13" must not
// find "18"), one in 4–5 letters, two from 6.
function allowedTypos(word: string): number {
  if (/\d/.test(word) || word.length <= 3) return 0;
  return word.length <= 5 ? 1 : 2;
}

type WordMatch = { score: number; fuzzy: boolean };
const NO_MATCH: WordMatch = { score: 0, fuzzy: false };

// `partial`: the last word, still being typed, so it may be the start
// of a longer word.
function matchWord(q: string, word: string, partial: boolean): WordMatch {
  if (word === q) return { score: 3, fuzzy: false };
  if (word.startsWith(q)) return { score: (partial ? 2.2 : 1.8) + q.length / word.length / 2, fuzzy: false };
  const k = allowedTypos(q);
  if (k === 0) return NO_MATCH;
  const d = editDistance(q, word, k);
  if (d <= k) return { score: 1.6 - 0.3 * d, fuzzy: true };
  if (partial && q.length >= 3) {
    let best = k + 1;
    for (const len of [q.length - 1, q.length, q.length + 1]) {
      if (len >= 3 && len <= word.length) best = Math.min(best, editDistance(q, word.slice(0, len), k));
    }
    if (best <= k) return { score: 1.3 - 0.3 * best, fuzzy: true };
  }
  return NO_MATCH;
}

export type SearchOptions = { near?: { lat: number; lon: number } | null };

export function searchStations(stations: Station[], query: string, opts: SearchOptions = {}): StationMatch[] {
  const words = normalise(query);
  if (words.length === 0) return [];
  // The last word is complete once a space or punctuation follows it.
  const lastPartial = /[\p{L}\p{N}]$/u.test(query.trim()) && !/\s$/.test(query);
  // "bule" is on its way to "bulevardul", which the names spell "bd".
  const lastAlternatives = lastPartial && words[words.length - 1].length >= 3
    ? LONG_FORMS.filter((l) => l.startsWith(words[words.length - 1])).map((l) => ABBREV[l])
    : [];
  const compactQuery = words.join('');

  const out: StationMatch[] = [];
  for (const st of stations) {
    let total = 0;
    let exact = true;
    let ok = true;
    const matchedWords = new Set<number>();
    const positions: number[] = [];
    for (let i = 0; i < words.length && ok; i++) {
      const partial = lastPartial && i === words.length - 1;
      let best = NO_MATCH;
      let at = -1;
      st.tokens.forEach((tok, j) => {
        let m = matchWord(words[i], tok, partial);
        if (partial) {
          for (const alt of lastAlternatives) {
            if (tok === alt && m.score < 2.5) m = { score: 2.5, fuzzy: false };
          }
        }
        if (m.score > best.score) { best = m; at = j; }
      });
      if (at < 0) { ok = false; break; }
      total += best.score;
      if (best.fuzzy) exact = false;
      matchedWords.add(at);
      positions.push(at);
    }

    let score: number;
    if (ok) {
      score = total / words.length;
      if (positions[0] === 0) score += 0.3;
      if (positions.every((p, i) => i === 0 || p > positions[i - 1])) score += 0.1;
    } else {
      // Spaces in the wrong place ("piataunirii", "pia ta unirii").
      const k = allowedTypos(compactQuery);
      if (compactQuery.length < 5 || editDistance(compactQuery, st.compact.slice(0, compactQuery.length), k) > k) continue;
      score = 1;
      exact = false;
      st.tokens.forEach((_, j) => matchedWords.add(j));
    }

    score -= 0.05 * Math.max(0, st.tokens.length - words.length);
    // Bigger stations and the city itself first: typing "unirii" means
    // Piața Unirii more often than the village street of that name.
    score += 0.1 * Math.log2(st.stops.length);
    if (st.inCity) score += 0.3;
    if (opts.near) {
      const [[s, w], [n, e]] = st.bounds;
      const d = metres(
        { stop_lat: (s + n) / 2, stop_lon: (w + e) / 2 } as Stop,
        { stop_lat: opts.near.lat, stop_lon: opts.near.lon } as Stop,
      );
      score += 0.4 * Math.exp(-d / 3000);
    }
    out.push({ station: st, score, exact, matchedWords });
  }

  out.sort((a, b) => b.score - a.score || a.station.name.localeCompare(b.station.name));
  // Once something matches as typed, typo guesses would only be noise.
  const anyExact = out.some((m) => m.exact);
  return (anyExact ? out.filter((m) => m.exact) : out).slice(0, MAX_RESULTS);
}
