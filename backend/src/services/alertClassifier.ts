// Romanian-aware classifier for STB notifications.
//
// Two pieces of work happen here:
//
//   1. Per-alert classification (`classifyAlert`) — runs at write time
//      from the alerts poller, persisted as the `deviation_state` enum
//      column on each alert row.
//
//   2. Per-line aggregation (`buildStateByLine`) — runs at read time
//      from the route handlers. Walks each line's active alerts in
//      chronological order, opening "deviation events" keyed by their
//      extracted location, and closing them when a resumption alert
//      mentions a matching location (or a *untargeted* resumption
//      mentions no location at all, which clears every open event for
//      that line).
//
// Why the two-stage design:
//
//   - Classification by keyword needs to be reproducible and fast; that's
//     a pure function over the alert text and runs once per upsert.
//
//   - Aggregation is where the actual *line state* logic lives — and that
//     logic is interesting. Naive "most recent classifiable" wins for
//     the common case but fails when STB posts a *targeted* resumption
//     that resolves only one of two parallel deviations, or when a
//     "this is still blocked" continuation alert is the newest message.
//     The timeline walk handles both correctly.
//
// Limitations (worth knowing before you trust this):
//
//   - Keyword-only. Future-tense phrasing ("va funcționa normal de la
//     ora 18:00") deliberately doesn't match the unlikely regex below
//     because the verb form is `functiona`, not `functioneaza`.
//   - Location extraction is a regex/tokenizer pass, not NLP. It pulls
//     enough signal (street + stop names) for the typical STB template
//     but will under-extract on unusual phrasings.
//   - Multi-status alerts ("Linia 1 blocata, Linia 2 normal" in one
//     body) are misclassified — the alert gets one verdict applied to
//     every listed line. STB doesn't write alerts this way today.

export type DeviationState = 'likely' | 'unlikely' | 'unknown';

/* =============================== normalize =============================== */

// Decode the HTML numeric/named entities STB embeds in `message` bodies
// (titles are plain). Without this, "Calea Mo&#537;ilor" tokenises as
// `["mo&#537", "ilor"]` instead of `["mosilor"]`, breaking any match
// against a clean title like "pe Calea Moșilor". Only the entities STB
// actually uses are covered — anything else passes through unchanged.
function decodeHtmlEntities(s: string): string {
  return s
    .replace(/&#(\d+);/g, (_, n) => {
      const code = Number(n);
      return Number.isFinite(code) ? String.fromCodePoint(code) : _;
    })
    .replace(/&#x([0-9a-f]+);/gi, (_, n) => {
      const code = parseInt(n, 16);
      return Number.isFinite(code) ? String.fromCodePoint(code) : _;
    })
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&nbsp;/g, ' ');
}

// Strip diacritics + lowercase. Romanian alerts mix `funcționează` and
// `functioneaza` freely depending on the dispatcher's keyboard layout;
// we want one canonical form so the regex below stays small. Entities
// are decoded first so `&#537;` (= ș) collapses to `s` along with the
// rest.
function normalize(s: string): string {
  return decodeHtmlEntities(s).toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '');
}

/* ============================ per-alert classifier ======================= */

// "<verb> normal" where the verb is `functioneaza` (3rd person present
// of `a funcționa`) or `circula` (3rd person present of `a circula`).
// Past tense `reluat(a|e|i)` also counts — STB uses it occasionally
// ("circulatia a fost reluata"). Word boundaries prevent false matches
// on longer compounds.
const RE_UNLIKELY = /\b(functioneaza|circula)\s+normal\b|\breluat[aei]?\b/;

// Deviation vocabulary. After normalize() all the diacritic forms
// (blocată / blocate / blocata / blocat) collapse to ASCII variants
// covered by the `[aei]?` suffix.
const RE_LIKELY =
  /\bblocat[aei]?\b|\bdeviat[aei]?\b|\bsuspendat[aei]?\b|\bintrerupt[aei]?\b/;

export function classifyAlert(
  title?: string | null,
  message?: string | null,
): DeviationState {
  const text = normalize(`${title ?? ''} ${message ?? ''}`);
  if (!text.trim()) return 'unknown';
  // Unlikely first: an explicit "functioneaza normal" trumps a passing
  // mention of the historic deviation in the same body.
  if (RE_UNLIKELY.test(text)) return 'unlikely';
  if (RE_LIKELY.test(text)) return 'likely';
  return 'unknown';
}

/* =========================== location extraction ========================= */

// Words that introduce a location phrase. After hitting one of these we
// start collecting the following 1–5 tokens until a terminator.
const STARTERS = new Set(['pe', 'la', 'intre']);

// Strong location qualifiers — unambiguous street/place/stop types. They
// can trigger a capture even when not preceded by a starter preposition
// (mid-sentence: "blocate pe Sos. A, Bd. B" — both halves register;
// "blocata pe Sos. X, statia Y" — Y registers as a separate location).
// Narrative qualifiers like `pasaj` or `tronson` are deliberately
// excluded from this set — they only trigger when preceded by a real
// starter (la / in / pe), so that a stray "Pasaj Y" tail of a sentence
// doesn't open a phantom capture from truncated text.
const STANDALONE_PREFIX = new Set([
  'sos', 'str', 'bd', 'calea', 'aleea', 'piata', 'zona',
  'statia', 'stația', 'intersectia', 'intersectie',
  'capatul', 'capetelor',
]);

// All location qualifiers — superset of the standalone ones plus
// structural nouns that show up around real STB phrasing ("la capătul
// de linie X", "la intersectia X cu Y", "pe tronsonul cuprins intre A
// și B"). These get *skipped* inside a capture (the identifying name
// follows) but the narrative ones at the tail of this list only trigger
// a capture when preceded by an explicit preposition like "la" or "in"
// — that way a stray "Pasaj Y" in the middle of a sentence doesn't
// open a phantom capture.
const NAMED_PREFIX = new Set([
  ...STANDALONE_PREFIX,
  'statia', 'stația', 'intersectia', 'intersectie',
  'capatul', 'capetelor',
  'intrarea', 'iesirea', 'ieșirea',
  'tronson', 'tronsonul',
  'sensul', 'giratoriu',
  'pasaj', 'pasajul',
]);

// Connective words that link two halves of a single location phrase
// ("capatul DE LINIE X", "intersectia X CU Y"). They never end a
// capture on their own — they're silently skipped. The 'de' check is
// look-ahead aware (handled inline) because `de` is overloaded:
// connective in "capatul de linie X" but terminator in "de la ora HH:MM"
// and "de pe Sos. Y". `linia` / `liniei` / `liniile` deliberately
// stay out — they appear in stop names like "stația Liniei" where they
// ARE the identifying word, not a connective.
const CONNECTIVES = new Set([
  'linie',
  'cu',
  'din',
]);

// Words that end a location phrase mid-capture. Either other
// prepositions ("blocata pe X SI Y"), other classification keywords
// that signal we've left the location clause, or narrative nouns that
// STB tacks onto longer alerts ("Pentru preluarea fluxului de calatori,
// autobuzul X se va folosi").
const TERMINATORS = new Set([
  'cauza', 'cauze', 'este', 'sens', 'sensuri', 'pana', 'dupa',
  'si', 'in', 'va', 'vor', 'spre', 'cand', 'ora', 'orele',
  'functioneaza', 'circula', 'blocat', 'blocata', 'blocate',
  'deviat', 'deviata', 'deviate', 'suspendat', 'suspendata', 'suspendate',
  'intrerupt', 'intrerupta', 'intrerupte',
  'evenimente', 'preluarea', 'fluxului', 'calatori', 'calatorilor',
  'autobuzele', 'autobuzul', 'autobuze',
  'tramvaie', 'tramvaiele', 'tramvaiul',
  'troleibuzul', 'troleibuzele', 'troleibuzelor',
  'la',
]);

// Single-word captures that are too generic to use on their own — these
// occur often enough in alert text ("Valea X", "Drumul Y") that a
// truncated capture down to just "valea" would create false matches
// across totally different streets. Multi-word captures starting with
// these are fine (the rest of the phrase carries the distinguishing
// information).
const GENERIC_SOLO = new Set([
  'valea', 'drumul', 'parcul', 'strada', 'cartier', 'cartierul',
  'sector', 'sectorul', 'capat', 'linie', 'capetelor',
]);

// Extracts the set of location tokens an alert mentions. Each token is a
// space-joined sequence of distinctive words (proper nouns + identifying
// tail). An *untargeted* alert ("Linia 25 funcționează normal de la ora
// 12:55", no street/stop mentioned) returns an empty array — that's the
// signal for "applies to the whole line".
//
// The output is intentionally fuzzy: small grammatical differences
// across two alerts about the same street should still produce
// overlapping captures, which `locationsMatch` then connects.
export function extractLocations(text: string): string[] {
  if (!text) return [];
  const cleaned = normalize(text)
    .replace(/[,;:./\-]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  const words = cleaned.split(' ').filter(Boolean);
  const out: string[] = [];
  let i = 0;
  while (i < words.length) {
    const w = words[i];
    let triggerStart = false;
    if (STARTERS.has(w)) {
      triggerStart = true;
      i++;
    } else if (w === 'in' && words[i + 1] && NAMED_PREFIX.has(words[i + 1])) {
      // "in zona X" / "in statia Y" — the `in` is a starter, the prefix
      // word gets skipped inside the capture loop below.
      triggerStart = true;
      i++;
    } else if (STANDALONE_PREFIX.has(w)) {
      // Strong prefix mid-sentence (after a comma, etc.): "blocate
      // pe Sos. A, Bd. B" — both halves trigger a capture. Narrative
      // prefixes (intrarea / tronson / pasaj / ...) are deliberately
      // excluded here so they only trigger inside an explicit "la X"
      // / "in X" / "pe X" phrase, where context makes them locations.
      triggerStart = true;
    }
    if (!triggerStart) {
      i++;
      continue;
    }

    const captured: string[] = [];
    while (i < words.length && captured.length < 5) {
      const w2 = words[i];
      // `de` is overloaded — terminator in time/place prepositions
      // ("de la", "de pe", "de ora") but a connective inside compound
      // location phrases ("capatul de linie X"). Disambiguate by the
      // next word.
      if (w2 === 'de') {
        const next = words[i + 1];
        if (next === 'la' || next === 'pe' || next === 'ora' || next === 'orele') break;
        i++;
        continue;
      }
      if (TERMINATORS.has(w2)) break;
      if (STARTERS.has(w2)) break;
      if (NAMED_PREFIX.has(w2)) {
        // Mid-capture prefix means we've hit the start of a NEW location
        // phrase — flush whatever we've collected so far and let the
        // outer loop re-trigger on this prefix word for the next phrase.
        // Handles "blocate pe Sos. A, Bd. B" → ["a", "b"] (two parallel
        // streets) and stop-after-street ("pe Sos. X, statia Y") →
        // ["x", "y"]. Intersections written with no separator
        // ("Sos. A/Bd. B") also split into two — they become two
        // independent tokens, which makes a targeted resumption on
        // either half cancel that half; in practice STB resolves both
        // sides of an intersection together so this is fine.
        if (captured.length > 0) break;
        // Empty capture: this prefix is the lead-in for the name we're
        // about to collect — skip it and keep going.
        i++;
        continue;
      }
      if (CONNECTIVES.has(w2)) {
        i++;
        continue;
      }
      if (/^\d+$/.test(w2)) {
        // Skip pure numbers (hour markers, sector ids, line numbers
        // that snuck in). Don't terminate the capture — street names
        // like "1 Decembrie" still get their non-numeric parts.
        i++;
        continue;
      }
      captured.push(w2);
      i++;
    }
    if (captured.length === 0) continue;
    if (captured.length === 1 && GENERIC_SOLO.has(captured[0])) continue;
    out.push(captured.join(' '));
  }
  return out;
}

// Decides whether two extracted location strings refer to the same
// real-world place. The matcher is intentionally lenient — two alerts
// about the same intersection often capture slightly different surface
// forms ("Sos. A" vs "Sos. A/Bd. B") and we want both to connect.
//
// Rules, in order:
//   1. Exact equality.
//   2. Substring match (with a minimum length on both sides so single
//      letters / two-letter tokens don't spuriously connect).
//   3. ≥1 shared token of length ≥6, OR ≥2 shared tokens of length ≥3
//      (catches word-order differences without admitting matches built
//      from generic short words like `i`, `de`, `ora`).
export function locationsMatch(a: string, b: string): boolean {
  if (a === b) return true;
  if (a.length < 4 || b.length < 4) return false;
  if (a.includes(b) || b.includes(a)) return true;
  const ta = new Set(a.split(' ').filter((w) => w.length >= 3));
  const tb = new Set(b.split(' ').filter((w) => w.length >= 3));
  let shared = 0;
  let hasLong = false;
  for (const w of ta) {
    if (!tb.has(w)) continue;
    shared++;
    if (w.length >= 6) hasLong = true;
  }
  return hasLong || shared >= 2;
}

function anyLocationMatch(a: string[], b: string[]): boolean {
  for (const x of a) for (const y of b) if (locationsMatch(x, y)) return true;
  return false;
}

/* ======================== per-line timeline aggregation ================== */

// Active alert as it arrives from the DB layer. Only the fields we need
// for aggregation are listed; the route handler is free to pass extras.
export type AlertForAggregation = {
  title: string | null;
  message: string | null;
  lines: unknown;
  deviationState: DeviationState | null;
  createdAt: number | null;
};

// Internal: one "open" deviation event in the per-line timeline walk.
// An empty `locations` array represents a deviation alert whose text
// didn't reveal a specific street/stop (rare — usually a brief
// continuation/restatement alert). Untargeted deviations are only
// closed by an untargeted resumption.
type OpenEvent = { locations: string[] };

// Derives the current state of ONE line from the chronological sequence
// of alerts that mention it.
//
// The algorithm:
//   - Walk alerts in created_at order, oldest first.
//   - On a `likely` alert with extracted locations → open a new event.
//   - On a `likely` alert with no extracted locations → if another
//     event is already open for this line, treat as continuation
//     (no-op); else open an untargeted event.
//   - On an `unlikely` alert with extracted locations → close any open
//     event whose locations overlap any of these (`anyLocationMatch`).
//     This is how a *targeted* resumption ("funcționează normal pe Sos.
//     X") cancels exactly the deviations at X without claiming to
//     resolve a parallel deviation on Sos. Y.
//   - On an `unlikely` alert with no extracted locations → clear every
//     open event for the line. This is the *untargeted* "Linia X
//     funcționează normal de la ora HH:MM" form STB uses when the line
//     is fully back to normal.
//   - `unknown` alerts are inert — they don't open events and don't
//     close them, but they do count as "we saw an alert" for the final
//     state collapse.
//
// Final state:
//   - any event still open  → `likely`
//   - else, any classifiable alert seen → `unlikely` (everything was
//     resolved by a resumption somewhere along the line)
//   - else, only unknown alerts → `unknown`
//   - else, no alerts at all → `unlikely` (no deviation means no
//     deviation — see the no-alerts-default rule)
export function deriveLineState(alerts: AlertForAggregation[]): DeviationState {
  if (alerts.length === 0) return 'unlikely';
  const sorted = [...alerts].sort(
    (a, b) => (a.createdAt ?? 0) - (b.createdAt ?? 0),
  );
  let open: OpenEvent[] = [];
  let sawAlert = false;
  let sawClassifiable = false;
  for (const a of sorted) {
    sawAlert = true;
    const ds = a.deviationState;
    if (ds !== 'likely' && ds !== 'unlikely') continue;
    sawClassifiable = true;

    const locs = extractLocations(`${a.title ?? ''} ${a.message ?? ''}`);

    if (ds === 'likely') {
      if (locs.length === 0) {
        // Continuation alert / location-less deviation. Reinforces an
        // existing open event for this line; only opens a new one if
        // nothing's open yet.
        if (open.length === 0) open.push({ locations: [] });
      } else {
        open.push({ locations: locs });
      }
    } else {
      // unlikely (resumption)
      if (locs.length === 0) {
        // Untargeted resumption — clears everything for this line.
        open = [];
      } else {
        // Targeted: drop open events that share at least one location
        // with this resumption. Untargeted opens (locations: []) are
        // not matched by a targeted resumption and stay open.
        open = open.filter((o) => {
          if (o.locations.length === 0) return true;
          return !anyLocationMatch(o.locations, locs);
        });
      }
    }
  }

  if (open.length > 0) return 'likely';
  if (sawClassifiable) return 'unlikely';
  if (sawAlert) return 'unknown';
  return 'unlikely';
}

// Build the per-line map for all currently-active alerts. Buckets each
// alert into every line short_name it mentions, then derives the state
// for that line by walking its own bucket.
export function buildStateByLine(
  alerts: AlertForAggregation[],
): Map<string, DeviationState> {
  const buckets = new Map<string, AlertForAggregation[]>();
  for (const a of alerts) {
    const lineArr = a.lines as Array<{ name?: string }> | null;
    if (!Array.isArray(lineArr)) continue;
    for (const L of lineArr) {
      const name = L?.name;
      if (!name) continue;
      const bucket = buckets.get(name);
      if (bucket) bucket.push(a);
      else buckets.set(name, [a]);
    }
  }
  const out = new Map<string, DeviationState>();
  for (const [name, bucket] of buckets) {
    out.set(name, deriveLineState(bucket));
  }
  return out;
}

// Per-route lookup with alias fallback. Absence from the map means the
// route has zero active alerts → `unlikely` (no alerts = no deviation).
export function routeDeviationState(
  shortName: string,
  aliases: string[],
  stateByLine: Map<string, DeviationState>,
): DeviationState {
  for (const name of [shortName, ...aliases]) {
    if (!name) continue;
    const s = stateByLine.get(name);
    if (s) return s;
  }
  return 'unlikely';
}
