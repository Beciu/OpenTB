import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { findGroup, useFavourites, type StopGroup } from '../lib/favourites';
import { streetOf } from '../lib/stopSearch';
import { useLang, useT, vehicleClassLabel } from '../lib/i18n';
import type { Stop } from '../types';
import { PinIcon } from './StopSearch';

// Favourite stops. The star at the top right of the map opens the one
// saved stop straight away (flies there and selects it, as a search pick
// does); with several saved it lists them, and picking one does the
// same. Stops are starred from their arrivals panel (FavouriteToggle).
// Stops open together are starred there as one group, listed after the
// single stops; picking a group opens all its stops. With nothing saved,
// the star sends out a short hint instead (EmptyHint).

const STAR_GOLD = '#F5B400';
// How long the no-favourites hint stays out.
const HINT_MS = 3000;
// Match .opentb-pop's transitions in styles.css.
const HINT_RETRACT_MS = 140;
// The hint sits this far below the star, and at least this far from the
// screen's edges.
const HINT_GAP_PX = 10;
const HINT_EDGE_PX = 12;

// A group's name: its stops' name when they share one ("Ghencea"), else
// the names joined ("Ghencea + Piața Presei"), the first three at most.
// Names differing only in diacritics are one name, spelt with them.
export function stopGroupTitle(names: string[]): string {
  const byKey = new Map<string, string>();
  for (const n of names) {
    if (!n) continue;
    const key = n.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();
    const had = byKey.get(key);
    if (!had || n.normalize('NFD').length > had.normalize('NFD').length) byKey.set(key, n);
  }
  const unique = [...byKey.values()];
  return unique.length > 3 ? `${unique.slice(0, 3).join(' + ')} + …` : unique.join(' + ');
}

export function FavouritesButton({ stops, selectedId, onPick, onPickGroup }: {
  stops: Stop[];
  selectedId: string | null;
  onPick: (stop: Stop) => void;
  onPickGroup: (stops: Stop[]) => void;
}) {
  const t = useT();
  const lang = useLang();
  const ids = useFavourites((s) => s.ids);
  const groups = useFavourites((s) => s.groups);
  const [open, setOpen] = useState(false);
  // Bumped by each tap on the star with nothing saved; 0 = no hint.
  const [hint, setHint] = useState(0);
  const starRef = useRef<HTMLButtonElement>(null);
  // Tapped before the stop list arrived: picked as soon as it does.
  const [pending, setPending] = useState<string | null>(null);
  const boxRef = useRef<HTMLDivElement>(null);

  const stopById = useMemo(() => new Map(stops.map((s) => [s.stop_id, s])), [stops]);
  // Saved stops the feed no longer has are left out once it has loaded.
  const saved = useMemo(
    () => (stops.length ? ids.filter((id) => stopById.has(id)) : ids),
    [ids, stops.length, stopById],
  );
  // Groups keep the stops the feed still has; one left is no group.
  const savedGroups = useMemo(
    () => groups
      .map((g) => ({ g, members: g.stopIds.flatMap((id) => stopById.get(id) ?? []) }))
      .filter(({ members }) => !stops.length || members.length >= 2),
    [groups, stops.length, stopById],
  );
  const total = saved.length + savedGroups.length;

  useEffect(() => {
    if (!pending) return;
    const stop = stopById.get(pending);
    if (stop) { setPending(null); onPick(stop); }
  }, [pending, stopById, onPick]);

  useEffect(() => {
    if (!open) return;
    const onDown = (e: PointerEvent) => {
      if (boxRef.current && !boxRef.current.contains(e.target as Node)) setOpen(false);
    };
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') setOpen(false); };
    document.addEventListener('pointerdown', onDown);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('pointerdown', onDown);
      document.removeEventListener('keydown', onKey);
    };
  }, [open]);

  const pick = (id: string) => {
    setOpen(false);
    const stop = stopById.get(id);
    if (stop) onPick(stop);
    else setPending(id);
  };

  const pickGroup = (members: Stop[]) => {
    setOpen(false);
    if (members.length) onPickGroup(members);
  };

  const onStar = () => {
    // Another tap sends the hint out afresh.
    if (total === 0) setHint(Date.now());
    else if (total === 1 && saved.length === 1) pick(saved[0]);
    else if (total === 1) pickGroup(savedGroups[0].members);
    else setOpen((o) => !o);
  };

  // Saving a stop from elsewhere makes the hint moot.
  useEffect(() => { if (total > 0) setHint(0); }, [total]);

  const only = total === 1 && saved.length === 1 ? stopById.get(saved[0]) : undefined;
  const onlyGroup = total === 1 && savedGroups.length === 1 ? savedGroups[0] : undefined;
  const label = only
    ? t('Go to {name}', { name: only.stop_name })
    : onlyGroup && onlyGroup.members.length
      ? t('Go to {name}', { name: stopGroupTitle(onlyGroup.members.map((m) => m.stop_name)) })
      : t('Favourite stops');

  return (
    <div ref={boxRef} className="pointer-events-auto shrink-0">
      <button
        ref={starRef}
        type="button"
        onClick={onStar}
        aria-label={label}
        title={label}
        aria-haspopup={total > 1 ? 'menu' : undefined}
        aria-expanded={total > 1 ? open : undefined}
        className="
          relative w-10 h-10 rounded-full
          bg-[color:var(--color-canvas-2)]
          border border-[color:var(--color-line)]
          hover:bg-[color:var(--color-surface-2)]
          shadow-[var(--shadow-pop)]
          flex items-center justify-center
          transition-colors
        "
      >
        {/* Gold once any stop is saved; hollow with none. */}
        <StarIcon filled={total > 0} size={20} />
        {total > 1 && (
          <span className="
            absolute -top-1 -right-1 min-w-[18px] h-[18px] px-1 rounded-full
            bg-[color:var(--color-primary)] text-[color:var(--color-primary-ink)]
            text-[10px] font-bold leading-[18px] text-center
          ">
            {total}
          </span>
        )}
      </button>

      {open && total > 0 && (
        <div
          role="menu"
          aria-label={t('Favourite stops')}
          // Hangs from the right edge of the positioned box around the
          // star (MapPage's top-right group), clear of the screen edge.
          className="
            absolute right-0 top-full mt-2
            w-[320px] max-w-[calc(100vw-1.5rem)]
            bg-[color:var(--color-surface)]
            border border-[color:var(--color-line)]
            rounded-[16px]
            shadow-[var(--shadow-pop)]
            overflow-hidden
          "
        >
          <div className="px-4 pt-2.5 pb-1 text-[11px] font-semibold uppercase tracking-wide text-[color:var(--color-text-3)]">
            {t('Favourite stops')}
          </div>
          <ul className="opentb-scroll max-h-[min(50dvh,26rem)] overflow-y-auto py-1">
            {saved.map((id) => {
              const stop = stopById.get(id);
              const street = stop ? streetOf(stop) : '';
              const detail = stop
                ? [street || t('Stop {id}', { id }), (stop.classes ?? []).map((c) => vehicleClassLabel(lang, c)).join(', ')]
                : [t('Loading…')];
              const current = id === selectedId;
              return (
                <li key={id}>
                  <button
                    type="button"
                    role="menuitem"
                    onClick={() => pick(id)}
                    aria-current={current || undefined}
                    className={`
                      w-full text-left flex items-center gap-3 px-4 py-2.5
                      hover:bg-[color:var(--color-surface-2)]
                      ${current ? 'bg-[color:var(--color-surface-2)]' : ''}
                    `}
                  >
                    {stop ? <PinIcon classes={stop.classes ?? []} regionalBus={stop.regional_bus_only} metroLines={stop.metro_lines} /> : <StarIcon filled size={14} />}
                    <span className="min-w-0 flex-1">
                      <span className="block text-[14px] text-[color:var(--color-text-1)] truncate">
                        {stop?.stop_name ?? t('Stop {id}', { id })}
                      </span>
                      <span className="block text-[12px] text-[color:var(--color-text-3)] truncate">
                        {detail.filter(Boolean).join(' · ')}
                      </span>
                    </span>
                  </button>
                </li>
              );
            })}
            {savedGroups.length > 0 && (
              <li aria-hidden className="px-4 pt-2.5 pb-1 text-[11px] font-semibold uppercase tracking-wide text-[color:var(--color-text-3)]">
                {t('Stops open together')}
              </li>
            )}
            {savedGroups.map(({ g, members }) => (
              <li key={g.id}>
                <GroupItem group={g} members={members} current={selectedId != null && g.stopIds.includes(selectedId)} onPick={() => pickGroup(members)} />
              </li>
            ))}
          </ul>
        </div>
      )}

      {hint > 0 && <EmptyHint key={hint} star={starRef} onDone={() => setHint(0)} />}
    </div>
  );
}

// "No favourite stops yet", sent out from under the star when it is
// tapped with nothing saved. It grows out of the star with the mode
// badges' overshooting glide, stays HINT_MS, then snaps back into it as
// fast as they retract. Placed from the star itself: just below it,
// centred on it, and slid sideways only as far as the screen edge needs;
// the caret and the point it grows from stay under the star.
function EmptyHint({ star, onDone }: { star: React.RefObject<HTMLButtonElement | null>; onDone: () => void }) {
  const t = useT();
  const ref = useRef<HTMLDivElement>(null);
  const [phase, setPhase] = useState<'in' | 'out' | 'back'>('in');
  // The timers run once per hint, whatever the parent re-renders.
  const doneRef = useRef(onDone);
  doneRef.current = onDone;

  useLayoutEffect(() => {
    const place = () => {
      const el = ref.current;
      const s = star.current?.getBoundingClientRect();
      if (!el || !s) return;
      // offsetWidth, not the on-screen box: that is still scaled down.
      const w = el.offsetWidth;
      const centre = s.left + s.width / 2;
      const left = Math.max(HINT_EDGE_PX, Math.min(window.innerWidth - HINT_EDGE_PX - w, centre - w / 2));
      el.style.left = `${Math.round(left)}px`;
      el.style.top = `${Math.round(s.bottom + HINT_GAP_PX)}px`;
      el.style.setProperty('--origin-x', `${Math.round(centre - left)}px`);
    };
    place();
    window.addEventListener('resize', place);
    return () => window.removeEventListener('resize', place);
  }, [star]);

  useEffect(() => {
    // Two frames so the start is painted before the glide.
    let raf = requestAnimationFrame(() => { raf = requestAnimationFrame(() => setPhase('out')); });
    const back = setTimeout(() => setPhase('back'), HINT_MS);
    const done = setTimeout(() => doneRef.current(), HINT_MS + HINT_RETRACT_MS);
    return () => { cancelAnimationFrame(raf); clearTimeout(back); clearTimeout(done); };
  }, []);

  return (
    <div
      ref={ref}
      role="status"
      className={`
        opentb-pop ${phase === 'out' ? 'is-out' : ''} ${phase === 'back' ? 'is-back' : ''}
        pointer-events-none
        fixed z-30
        w-[260px] max-w-[calc(100vw-1.5rem)]
        bg-[color:var(--color-surface)]
        border border-[color:var(--color-line)]
        rounded-[16px]
        shadow-[var(--shadow-pop)]
        px-4 py-3
      `}
    >
      {/* The caret up to the star. */}
      <span
        aria-hidden
        className="absolute -top-[6px] w-3 h-3 rotate-45 bg-[color:var(--color-surface)] border-l border-t border-[color:var(--color-line)]"
        style={{ left: 'calc(var(--origin-x, 20px) - 6px)' }}
      />
      <p className="text-[14px] text-[color:var(--color-text-1)]">{t('No favourite stops yet')}</p>
      <p className="mt-1 text-[12px] text-[color:var(--color-text-3)]">
        {t('Open a stop and tap the star next to its name to save it here.')}
      </p>
    </div>
  );
}

// A saved group in the favourites menu: its name, and its stops' streets.
function GroupItem({ group, members, current, onPick }: {
  group: StopGroup; members: Stop[]; current: boolean; onPick: () => void;
}) {
  const t = useT();
  const streets = [...new Set(members.map(streetOf).filter(Boolean))];
  return (
    <button
      type="button"
      role="menuitem"
      onClick={onPick}
      aria-current={current || undefined}
      className={`
        w-full text-left flex items-center gap-3 px-4 py-2.5
        hover:bg-[color:var(--color-surface-2)]
        ${current ? 'bg-[color:var(--color-surface-2)]' : ''}
      `}
    >
      <StackIcon />
      <span className="min-w-0 flex-1">
        <span className="block text-[14px] text-[color:var(--color-text-1)] truncate">
          {members.length ? stopGroupTitle(members.map((m) => m.stop_name)) : t('Loading…')}
        </span>
        <span className="block text-[12px] text-[color:var(--color-text-3)] truncate">
          {[t('{n} stops', { n: members.length || group.stopIds.length }), streets.join(', ')].filter(Boolean).join(' · ')}
        </span>
      </span>
    </button>
  );
}

// Two stop rings, one over the other: several stops.
export function StackIcon() {
  return (
    <svg width="22" height="22" viewBox="0 0 24 24" aria-hidden className="shrink-0">
      <circle cx="15" cy="9" r="6" fill="none" stroke="var(--color-text-3)" strokeWidth="2.2" />
      <circle cx="9" cy="15" r="6" fill="var(--color-canvas-2)" stroke="var(--color-primary)" strokeWidth="2.6" />
    </svg>
  );
}

// The star beside a stop's name in its arrivals panel: saves or removes
// it. With several stops open (`stopIds`), it saves them as one group.
export function FavouriteToggle({ stopId, stopIds }: { stopId: string; stopIds?: string[] }) {
  const t = useT();
  const many = stopIds && stopIds.length >= 2 ? stopIds : null;
  const saved = useFavourites((s) => (many ? findGroup(s.groups, many) != null : s.ids.includes(stopId)));
  const toggle = useFavourites((s) => s.toggle);
  const toggleGroup = useFavourites((s) => s.toggleGroup);
  const label = many
    ? (saved ? t('Remove these stops from favourites') : t('Save these stops to favourites'))
    : (saved ? t('Remove from favourites') : t('Add to favourites'));
  return (
    <button
      type="button"
      onClick={() => (many ? toggleGroup(many) : toggle(stopId))}
      aria-label={label}
      aria-pressed={saved}
      title={label}
      className="
        shrink-0
        w-11 h-11 desktop:w-9 desktop:h-9 rounded-full
        text-[color:var(--color-text-2)] hover:text-[color:var(--color-text-1)]
        hover:bg-[color:var(--color-surface)]
        transition-colors
        flex items-center justify-center
      "
    >
      {/* Re-keyed so the pop plays on every change. */}
      <span key={String(saved)} className={saved ? 'opentb-star-pop flex' : 'flex'}>
        <StarIcon filled={saved} size={20} />
      </span>
    </button>
  );
}

function StarIcon({ filled, size }: { filled: boolean; size: number }) {
  return (
    <svg
      width={size} height={size} viewBox="0 0 24 24"
      fill={filled ? STAR_GOLD : 'none'}
      stroke={filled ? STAR_GOLD : 'currentColor'}
      strokeWidth="1.8" strokeLinejoin="round" aria-hidden
      className="shrink-0 text-[color:var(--color-text-2)]"
    >
      <path d="M12 3.6l2.55 5.2 5.7.83-4.13 4.02.98 5.68L12 16.64l-5.1 2.69.98-5.68L3.75 9.63l5.7-.83z" />
    </svg>
  );
}
