// Simple mode (Settings › Simple mode): the whole app on one screen, for
// people who only want to know when their bus comes. Big text, big
// buttons, no tabs. Four ways to a stop (my stops, near me, search, a
// plain map) and the stop's next arrivals, refreshed on their own.
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { fetchStops, knownStops } from '../api';
import { useSettings } from '../store';
import { useFavourites, findGroup } from '../lib/favourites';
import { stationsOf, searchStations, type Station } from '../lib/stopSearch';
import { useStopsArrivals } from '../lib/stopsArrivals';
import { hasEta, lineKey, visibleLines } from '../lib/arrivals';
import { groupArrivalLines } from '../lib/lineGroups';
import { useBackCloses } from '../lib/backCloses';
import { stopGroupTitle } from './FavouriteStops';
import { useT, type Translate } from '../lib/i18n';
import { inkOn } from '../lib/ink';
import type { ArrivalLine, Stop } from '../types';
import { etaMinutes } from '../format';
import { SimpleMap, type SimplePlace } from './SimpleMap';

// A place picked on the home screen: one or more stops shown together.
type Place = SimplePlace;
type Screen = 'home' | 'near' | 'search';
type Pos = { lat: number; lon: number };
type StopsState = { list: Stop[]; status: 'loading' | 'ready' | 'failed' };

const REFRESH_MS = 15_000;
const NEAR_COUNT = 5;

export function SimpleHome() {
  const t = useT();
  const [stops, setStops] = useState<StopsState>(() => ({ list: knownStops() ?? [], status: 'loading' }));
  const [screen, setScreen] = useState<Screen>('home');
  const [place, setPlace] = useState<Place | null>(null);
  // Kept here, not in the screens, so Back from a stop finds the list as
  // it was left; both start fresh when the list itself is left.
  const [query, setQuery] = useState('');
  const [pos, setPos] = useState<Pos | null>(null);
  const [mapOpen, setMapOpen] = useState(false);
  const scroller = useRef<HTMLDivElement>(null);

  const loadStops = useCallback(() => {
    setStops((s) => ({ ...s, status: 'loading' }));
    fetchStops()
      .then((list) => setStops({ list, status: 'ready' }))
      .catch(() => setStops((s) => ({ ...s, status: s.list.length ? 'ready' : 'failed' })));
  }, []);
  useEffect(loadStops, [loadStops]);
  const stations = stationsOf(stops.list);

  // The phone's back button closes the stop, then the list, as the
  // on-screen Back does; on the home screen it leaves the app as usual.
  const closeScreen = useCallback(() => { setScreen('home'); setQuery(''); setPos(null); }, []);
  const closePlace = useCallback(() => setPlace(null), []);
  useBackCloses(screen !== 'home', closeScreen);
  useBackCloses(!!place, closePlace);
  const closeMap = useCallback(() => setMapOpen(false), []);
  useBackCloses(mapOpen, closeMap);
  const pickFromMap = (p: Place) => { setMapOpen(false); setPlace(p); };
  const back = () => (place ? closePlace() : closeScreen());

  // Every screen starts at its top.
  useEffect(() => { scroller.current?.scrollTo(0, 0); }, [screen, place]);

  return (
    <div ref={scroller} className="opentb-scroll h-full overflow-y-auto bg-[color:var(--color-canvas)] text-[color:var(--color-text-1)]">
      <div className="max-w-xl mx-auto px-4 pt-[max(16px,env(safe-area-inset-top))] pb-[max(32px,env(safe-area-inset-bottom))] space-y-4">
        {place ? (
          <StopScreen key={place.stopIds.join('|')} place={place} onBack={back} t={t}
            stops={stops.list} stations={stations} onPick={setPlace} />
        ) : screen === 'near' ? (
          <NearScreen stations={stations} stops={stops} onRetryStops={loadStops} onPick={setPlace} onBack={back} t={t} pos={pos} setPos={setPos} />
        ) : screen === 'search' ? (
          <SearchScreen stations={stations} stops={stops} onRetryStops={loadStops} onPick={setPlace} onBack={back} t={t} q={query} setQ={setQuery} />
        ) : (
          <HomeScreen stops={stops} onScreen={setScreen} onPick={setPlace} onMap={() => setMapOpen(true)} t={t} />
        )}
      </div>
      {mapOpen && !place && (
        <SimpleMap stops={stops.list} stations={stations} onPick={pickFromMap} onBack={closeMap} t={t} />
      )}
    </div>
  );
}

/* ---------- Home ---------- */

function HomeScreen({ stops, onScreen, onPick, onMap, t }: {
  stops: StopsState; onScreen: (s: Screen) => void; onPick: (p: Place) => void; onMap: () => void; t: Translate;
}) {
  const { ids, groups } = useFavourites();
  const byId = useMemo(() => new Map(stops.list.map((s) => [s.stop_id, s])), [stops.list]);
  const nameOf = (id: string) => byId.get(id)?.stop_name ?? '';
  // Saved groups and saved stops; a stop the list no longer has is left out.
  const mine: Place[] = [
    ...groups.map((g) => ({ title: stopGroupTitle(g.stopIds.map(nameOf)), stopIds: g.stopIds })),
    ...ids.map((id) => ({ title: nameOf(id), stopIds: [id] })),
  ].filter((p) => p.title);
  const hasSaved = ids.length + groups.length > 0;

  return (
    <>
      <h1 className="text-[30px] font-bold leading-tight">{t('When does my bus come?')}</h1>

      <BigButton icon="📍" label={t('Stops near me')} onClick={() => onScreen('near')} primary />
      <BigButton icon="🔍" label={t('Find a stop')} onClick={() => onScreen('search')} primary />
      <BigButton icon="🗺️" label={t('Map')} onClick={onMap} primary />

      <h2 className="pt-4 text-[26px] font-bold">{t('My stops')}</h2>
      {mine.length ? (
        mine.map((p) => <BigButton key={p.stopIds.join('|')} icon="⭐" label={p.title} onClick={() => onPick(p)} />)
      ) : hasSaved && stops.status === 'loading' ? (
        <Message text={t('Loading…')} />
      ) : hasSaved && stops.status === 'failed' ? (
        <Message text={t('I can’t load the stops. Check that the phone has internet.')} />
      ) : (
        <Message text={t('No saved stops yet. Open a stop and press “Save this stop”.')} muted />
      )}

      <LeaveSimpleMode t={t} />
    </>
  );
}

// Two taps, so a stray one doesn't drop someone into the full app.
function LeaveSimpleMode({ t }: { t: Translate }) {
  const setSimpleMode = useSettings((s) => s.setSimpleMode);
  const [asking, setAsking] = useState(false);
  if (!asking) {
    return (
      <div className="pt-10">
        <button
          type="button"
          onClick={() => setAsking(true)}
          className="w-full min-h-[56px] rounded-2xl border-2 border-[color:var(--color-line)] text-[18px] font-semibold text-[color:var(--color-text-2)]"
        >
          {t('Full app')}
        </button>
      </div>
    );
  }
  return (
    <div className="pt-10 space-y-3">
      <Message text={t('The full app shows more on the map and has more settings. It is harder to use.')} />
      <button type="button" onClick={() => setAsking(false)}
        className="w-full min-h-[64px] rounded-2xl bg-[color:var(--color-primary)] text-[color:var(--color-primary-ink)] text-[20px] font-bold">
        {t('Stay in simple mode')}
      </button>
      <button type="button" onClick={() => setSimpleMode(false)}
        className="w-full min-h-[56px] rounded-2xl border-2 border-[color:var(--color-line)] text-[18px] font-semibold">
        {t('Open the full app')}
      </button>
    </div>
  );
}

/* ---------- Near me ---------- */

function NearScreen({ stations, stops, onRetryStops, onPick, onBack, t, pos, setPos }: {
  stations: Station[]; stops: StopsState; onRetryStops: () => void;
  onPick: (p: Place) => void; onBack: () => void; t: Translate;
  pos: Pos | null; setPos: (p: Pos) => void;
}) {
  const [failed, setFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    // Back from a stop: the place found a moment ago still holds.
    if (pos && attempt === 0) return;
    if (!navigator.geolocation) { setFailed(true); return; }
    let live = true;
    setFailed(false);
    navigator.geolocation.getCurrentPosition(
      (p) => { if (live) setPos({ lat: p.coords.latitude, lon: p.coords.longitude }); },
      () => { if (live) setFailed(true); },
      { enableHighAccuracy: true, timeout: 20_000, maximumAge: 60_000 },
    );
    return () => { live = false; };
  }, [attempt]);

  const near = useMemo(() => {
    if (!pos) return [];
    return stations
      .map((st) => ({ st, d: metres(pos, centre(st)) }))
      .sort((a, b) => a.d - b.d)
      .slice(0, NEAR_COUNT);
  }, [stations, pos]);

  let body: React.ReactNode;
  if (stops.status === 'failed') {
    body = <NoStops onRetry={onRetryStops} t={t} />;
  } else if (failed) {
    body = (
      <>
        <Message text={t('I can’t find where you are. Turn on Location on your phone, or use “Find a stop”.')} />
        <RetryButton onClick={() => setAttempt((n) => n + 1)} t={t} />
      </>
    );
  } else if (!pos || !stations.length) {
    body = <Message text={t('Looking for you…')} />;
  } else {
    body = near.map(({ st, d }) => (
      <BigButton key={st.key} label={st.name} sub={t('{m} m away', { m: Math.round(d / 10) * 10 })}
        onClick={() => onPick(stationPlace(st))} />
    ));
  }

  return (
    <>
      <BackButton onBack={onBack} t={t} />
      <h1 className="text-[30px] font-bold">{t('Stops near me')}</h1>
      {body}
    </>
  );
}

/* ---------- Search ---------- */

function SearchScreen({ stations, stops, onRetryStops, onPick, onBack, t, q, setQ }: {
  stations: Station[]; stops: StopsState; onRetryStops: () => void;
  onPick: (p: Place) => void; onBack: () => void; t: Translate;
  q: string; setQ: (q: string) => void;
}) {
  const hits = useMemo(() => searchStations(stations, q), [stations, q]);
  return (
    <>
      <BackButton onBack={onBack} t={t} />
      <h1 className="text-[30px] font-bold">{t('Find a stop')}</h1>
      <input
        type="search"
        value={q}
        onChange={(e) => setQ(e.target.value)}
        autoFocus
        placeholder={t('Type the stop’s name')}
        aria-label={t('Type the stop’s name')}
        enterKeyHint="search"
        autoComplete="off"
        className="w-full min-h-[64px] px-4 rounded-2xl border-2 border-[color:var(--color-primary)] bg-[color:var(--color-surface)] text-[22px] placeholder:text-[color:var(--color-text-2)] focus:outline-none"
      />
      {stops.status === 'failed' ? (
        <NoStops onRetry={onRetryStops} t={t} />
      ) : q.trim() && stops.status === 'loading' ? (
        <Message text={t('Loading…')} />
      ) : q.trim() && !hits.length ? (
        <Message text={t('No stop with this name. Check the spelling, or type only part of it.')} />
      ) : (
        hits.map(({ station }) => (
          <BigButton key={station.key} label={station.name} sub={station.locality || station.street}
            onClick={() => onPick(stationPlace(station))} />
        ))
      )}
    </>
  );
}

/* ---------- One stop ---------- */

function StopScreen({ place, onBack, t, stops, stations, onPick }: {
  place: Place; onBack: () => void; t: Translate;
  stops: Stop[]; stations: Station[]; onPick: (p: Place) => void;
}) {
  const [mapOpen, setMapOpen] = useState(false);
  const closeMap = useCallback(() => setMapOpen(false), []);
  useBackCloses(mapOpen, closeMap);
  const { arrivalsSource, arrivalsHorizonSec } = useSettings();
  const fav = useFavourites();
  const byStop = useStopsArrivals(place.stopIds, {
    source: arrivalsSource, horizonSec: arrivalsHorizonSec, refreshMs: REFRESH_MS,
  });
  const states = useMemo(() => place.stopIds.map((id) => byStop[id]), [byStop, place]);
  const anyData = states.some((s) => s?.data);
  const waiting = states.some((s) => !s || (s.loading && !s.data && !s.error));
  const allFailed = states.length > 0 && states.every((s) => s?.error && !s.data);
  // Every stop's lines together, the soonest first; and, for the map, each
  // line under the stop it came from, so its buses' paths end at that stop
  // (a station's other platform can be across the road).
  const { lines, perStop } = useMemo(() => {
    const seen = new Set<string>();
    const all: ArrivalLine[] = [];
    const groups: { stopId: string; lines: ArrivalLine[] }[] = [];
    states.forEach((s, i) => {
      const mine: ArrivalLine[] = [];
      // M5's two branches as one line, as in the full stop panel.
      for (const L of groupArrivalLines(visibleLines(s?.data ?? null))) {
        if (seen.has(lineKey(L))) continue;
        seen.add(lineKey(L));
        all.push(L);
        mine.push(L);
      }
      groups.push({ stopId: place.stopIds[i], lines: mine });
    });
    return { lines: all.sort((a, b) => firstEta(a) - firstEta(b)), perStop: groups };
  }, [byStop, place]);

  const single = place.stopIds.length === 1;
  const saved = single ? fav.ids.includes(place.stopIds[0]) : !!findGroup(fav.groups, place.stopIds);
  const toggleSaved = () => (single ? fav.toggle(place.stopIds[0]) : fav.toggleGroup(place.stopIds));

  let body: React.ReactNode;
  if (lines.length) body = lines.map((L) => <LineCard key={lineKey(L)} line={L} t={t} />);
  else if (allFailed) body = <Message text={t('I can’t load the times. Check that the phone has internet. I’ll try again on my own.')} />;
  else if (waiting || !anyData) body = <Message text={t('Loading…')} />;
  else body = <Message text={t('Nothing is coming to this stop soon.')} />;

  return (
    <>
      <BackButton onBack={onBack} t={t} />
      <h1 className="text-[30px] font-bold leading-tight">{place.title}</h1>
      <button
        type="button"
        onClick={toggleSaved}
        aria-pressed={saved}
        className={`w-full min-h-[60px] rounded-2xl text-[20px] font-semibold border-2 ${saved
          ? 'border-[color:var(--color-gold)] text-[color:var(--color-gold)]'
          : 'border-[color:var(--color-line)] text-[color:var(--color-text-1)]'}`}
      >
        {saved ? `★ ${t('Saved in My stops')}` : `☆ ${t('Save this stop')}`}
      </button>
      <button
        type="button"
        onClick={() => setMapOpen(true)}
        className="w-full min-h-[60px] rounded-2xl text-[20px] font-semibold border-2 border-[color:var(--color-line)]"
      >
        🗺️ {t('See the buses on the map')}
      </button>
      {body}
      {lines.length > 0 && (
        <>
          <p className="flex items-center gap-3 text-[19px] leading-snug">
            <LiveDot />
            <span>{t('Green dot: we see where the vehicle is now. No dot: the time comes from the timetable.')}</span>
          </p>
          <Message text={t('The times update on their own.')} muted />
        </>
      )}
      {mapOpen && (
        <SimpleMap stops={stops} stations={stations} place={place} lines={lines} perStop={perStop} onPick={onPick} onBack={closeMap} t={t} />
      )}
    </>
  );
}

function LineCard({ line, t }: { line: ArrivalLine; t: Translate }) {
  const next = line.vehicles_upcoming.filter(hasEta).slice(0, 3);
  const bg = line.color ? (line.color.startsWith('#') ? line.color : `#${line.color}`) : '#3a4250';
  return (
    <div className="rounded-2xl bg-[color:var(--color-surface)] border-2 border-[color:var(--color-line)] p-4">
      <div className="flex items-center gap-3">
        <span className="shrink-0 min-w-[64px] h-[48px] px-3 rounded-xl inline-flex items-center justify-center text-[26px] font-bold"
          style={{ background: bg, color: inkOn(bg) }}>
          {line.name}
        </span>
        {line.direction_name && (
          <span className="min-w-0 text-[21px] leading-snug">{t('to {place}', { place: line.direction_name })}</span>
        )}
      </div>
      <div className="mt-3 flex flex-wrap gap-x-5 gap-y-1 items-baseline">
        {next.map((u, i) => (
          <span key={i} className={`inline-flex items-center gap-2 ${i === 0 ? 'text-[36px] font-bold' : 'text-[24px] font-semibold text-[color:var(--color-text-2)]'}`}>
            {minutes(u.arriving_time, t, line.class === 'metro')}
            {u.is_live && <LiveDot label={t('Live')} />}
          </span>
        ))}
      </div>
    </div>
  );
}

/* ---------- Pieces ---------- */

// The full app's live dot, bigger and still (no pulse).
function LiveDot({ label }: { label?: string }) {
  return (
    <span role={label ? 'img' : undefined} aria-label={label} aria-hidden={label ? undefined : true}
      className="shrink-0 inline-block w-[18px] h-[18px] rounded-full bg-[color:var(--color-ok)]" />
  );
}

function BigButton({ icon, label, sub, onClick, primary }: {
  icon?: string; label: string; sub?: string; onClick: () => void; primary?: boolean;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      className={`w-full min-h-[76px] px-5 py-3 rounded-2xl flex items-center gap-4 text-left border-2 ${primary
        ? 'bg-[color:var(--color-primary)] border-transparent text-[color:var(--color-primary-ink)]'
        : 'bg-[color:var(--color-surface)] border-[color:var(--color-line)]'}`}
    >
      {icon && <span aria-hidden className="text-[30px] leading-none">{icon}</span>}
      <span className="min-w-0 flex-1">
        <span className="block text-[23px] font-bold leading-tight">{label}</span>
        {sub && <span className="block mt-1 text-[18px] text-[color:var(--color-text-2)]">{sub}</span>}
      </span>
      <span aria-hidden className="text-[30px] leading-none">›</span>
    </button>
  );
}

function BackButton({ onBack, t }: { onBack: () => void; t: Translate }) {
  return (
    <button type="button" onClick={onBack}
      className="min-h-[60px] px-6 rounded-2xl border-2 border-[color:var(--color-line)] text-[21px] font-semibold">
      ‹ {t('Back')}
    </button>
  );
}

function RetryButton({ onClick, t }: { onClick: () => void; t: Translate }) {
  return (
    <button type="button" onClick={onClick}
      className="w-full min-h-[64px] rounded-2xl bg-[color:var(--color-primary)] text-[color:var(--color-primary-ink)] text-[21px] font-bold">
      {t('Try again')}
    </button>
  );
}

function NoStops({ onRetry, t }: { onRetry: () => void; t: Translate }) {
  return (
    <>
      <Message text={t('I can’t load the stops. Check that the phone has internet.')} />
      <RetryButton onClick={onRetry} t={t} />
    </>
  );
}

function Message({ text, muted }: { text: string; muted?: boolean }) {
  return (
    <p role="status" className={`text-[21px] leading-snug ${muted ? 'text-[color:var(--color-text-2)]' : ''}`}>{text}</p>
  );
}

function minutes(sec: number | null, t: Translate, metro: boolean): string {
  if (sec == null) return '';
  if (Math.round(sec / 60) < 1) return t('now');
  return t('{n} min', { n: etaMinutes(sec, metro) });
}

const firstEta = (L: ArrivalLine) => L.vehicles_upcoming.find(hasEta)?.arriving_time ?? Infinity;

const stationPlace = (st: Station): Place => ({ title: st.name, stopIds: st.stops.map((s) => s.stop_id) });

const centre = (st: Station) => ({
  lat: (st.bounds[0][0] + st.bounds[1][0]) / 2,
  lon: (st.bounds[0][1] + st.bounds[1][1]) / 2,
});

// Straight-line distance, good enough at city scale.
function metres(a: { lat: number; lon: number }, b: { lat: number; lon: number }): number {
  const k = Math.PI / 180;
  const x = (b.lon - a.lon) * k * Math.cos(((a.lat + b.lat) / 2) * k);
  const y = (b.lat - a.lat) * k;
  return Math.sqrt(x * x + y * y) * 6_371_000;
}
