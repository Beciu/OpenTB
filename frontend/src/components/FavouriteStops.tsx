import { useEffect, useMemo, useRef, useState } from 'react';
import { useFavourites } from '../lib/favourites';
import { streetOf } from '../lib/stopSearch';
import { useLang, useT, vehicleClassLabel } from '../lib/i18n';
import type { Stop } from '../types';
import { PinIcon } from './StopSearch';

// Favourite stops. The star at the top right of the map opens the one
// saved stop straight away (flies there and selects it, as a search pick
// does); with several saved it lists them, and picking one does the
// same. Stops are starred from their arrivals panel (FavouriteToggle).

const STAR_GOLD = '#F5B400';

export function FavouritesButton({ stops, selectedId, onPick }: {
  stops: Stop[];
  selectedId: string | null;
  onPick: (stop: Stop) => void;
}) {
  const t = useT();
  const lang = useLang();
  const ids = useFavourites((s) => s.ids);
  const [open, setOpen] = useState(false);
  // Tapped before the stop list arrived: picked as soon as it does.
  const [pending, setPending] = useState<string | null>(null);
  const boxRef = useRef<HTMLDivElement>(null);

  const stopById = useMemo(() => new Map(stops.map((s) => [s.stop_id, s])), [stops]);
  // Saved stops the feed no longer has are left out once it has loaded.
  const saved = useMemo(
    () => (stops.length ? ids.filter((id) => stopById.has(id)) : ids),
    [ids, stops.length, stopById],
  );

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

  const onStar = () => {
    if (saved.length === 1) pick(saved[0]);
    else setOpen((o) => !o);
  };

  const only = saved.length === 1 ? stopById.get(saved[0]) : undefined;
  const label = only
    ? t('Go to {name}', { name: only.stop_name })
    : t('Favourite stops');

  return (
    <div ref={boxRef} className="relative pointer-events-auto shrink-0 ml-auto">
      <button
        type="button"
        onClick={onStar}
        aria-label={label}
        title={label}
        aria-haspopup={saved.length === 1 ? undefined : 'menu'}
        aria-expanded={saved.length === 1 ? undefined : open}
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
        <StarIcon filled={saved.length > 0} size={20} />
        {saved.length > 1 && (
          <span className="
            absolute -top-1 -right-1 min-w-[18px] h-[18px] px-1 rounded-full
            bg-[color:var(--color-primary)] text-[color:var(--color-primary-ink)]
            text-[10px] font-bold leading-[18px] text-center
          ">
            {saved.length}
          </span>
        )}
      </button>

      {open && (
        <div
          role="menu"
          aria-label={t('Favourite stops')}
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
          {saved.length === 0 ? (
            <div className="px-4 pb-3 pt-1">
              <p className="text-[14px] text-[color:var(--color-text-1)]">{t('No favourite stops yet')}</p>
              <p className="mt-1 text-[12px] text-[color:var(--color-text-3)]">
                {t('Open a stop and tap the star next to its name to save it here.')}
              </p>
            </div>
          ) : (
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
                      {stop ? <PinIcon classes={stop.classes ?? []} regionalBus={stop.regional_bus_only} /> : <StarIcon filled size={14} />}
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
            </ul>
          )}
        </div>
      )}
    </div>
  );
}

// The star beside a stop's name in its arrivals panel: saves or removes it.
export function FavouriteToggle({ stopId }: { stopId: string }) {
  const t = useT();
  const saved = useFavourites((s) => s.ids.includes(stopId));
  const toggle = useFavourites((s) => s.toggle);
  const label = saved ? t('Remove from favourites') : t('Add to favourites');
  return (
    <button
      type="button"
      onClick={() => toggle(stopId)}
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
