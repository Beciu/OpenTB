// Add a registration plate for any vehicle, not only one about to reach
// the stop (the arrivals card asks then). The rider finds the vehicle by
// what they know: its fleet number, the line it runs, its type, its model.
// Every field narrows the others: a field left empty fills itself in when
// only one answer fits the rest, and the type and model lists offer only
// what still fits. The plate goes in with the same prompt as on the
// arrivals card (ArrivalsPanel PlatePrompt, backend routes/plates).

import { useEffect, useMemo, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { fetchVehicleCatalog, type CatalogVehicle } from '../api';
import { PageHeader } from '../components/PageHeader';
import { Plate, PlatePrompt } from '../components/ArrivalsPanel';
import { useLang, useT, vehicleClassLabel } from '../lib/i18n';

type Key = 'fleet' | 'line' | 'cls' | 'model';
type Criteria = Record<Key, string>;
const SHOWN = 40;
const lineOf = (s: string) => s.trim().toUpperCase();

// Whether a vehicle fits every filled criterion except `skip`.
function fits(v: CatalogVehicle, c: Criteria, skip?: Key): boolean {
  return (skip === 'fleet' || !c.fleet || v.fleet.startsWith(c.fleet))
    && (skip === 'line' || !c.line || lineOf(v.line ?? '') === lineOf(c.line))
    && (skip === 'cls' || !c.cls || v.class === c.cls)
    && (skip === 'model' || !c.model || (v.model ?? '') === c.model);
}

const valueOf = (v: CatalogVehicle, k: Key): string =>
  k === 'fleet' ? v.fleet : k === 'line' ? (v.line ?? '') : k === 'cls' ? v.class : (v.model ?? '');

export function PlatesPage() {
  const t = useT();
  const lang = useLang();
  const [params] = useSearchParams();
  const [all, setAll] = useState<CatalogVehicle[] | null>(null);
  const [failed, setFailed] = useState(false);
  const [c, setC] = useState<Criteria>({ fleet: params.get('fleet') ?? '', line: '', cls: '', model: '' });
  const [onlyMissing, setOnlyMissing] = useState(true);
  const [picked, setPicked] = useState<string | null>(params.get('fleet'));

  useEffect(() => {
    const ac = new AbortController();
    fetchVehicleCatalog(ac.signal).then(setAll).catch(() => { if (!ac.signal.aborted) setFailed(true); });
    return () => ac.abort();
  }, []);

  const pool = useMemo(() => (all ?? []).filter((v) => !onlyMissing || !v.plate), [all, onlyMissing]);
  const matches = useMemo(() => pool.filter((v) => fits(v, c))
    .sort((a, b) => Number(b.live) - Number(a.live) || Number(a.fleet) - Number(b.fleet)), [pool, c]);

  // The values each field can still take, given the other fields, by count.
  const facet = (k: Key) => {
    const n = new Map<string, number>();
    for (const v of pool) if (fits(v, c, k)) { const x = valueOf(v, k); if (x) n.set(x, (n.get(x) ?? 0) + 1); }
    return [...n].sort((a, b) => a[0].localeCompare(b[0], 'ro', { numeric: true }));
  };
  // A field left empty that only one value fits: found by the others.
  const found = (k: Key): string | null => {
    if (c[k] || matches.length === 0) return null;
    const first = valueOf(matches[0], k);
    return first && matches.every((v) => valueOf(v, k) === first) ? first : null;
  };
  const set = (k: Key, v: string) => { setC((o) => ({ ...o, [k]: v })); setPicked(null); };

  // The number typed belongs to a vehicle that already has a plate.
  const known = c.fleet ? (all ?? []).find((v) => v.fleet === c.fleet && v.plate) : undefined;
  const lines = facet('line');
  const classes = facet('cls');
  const models = facet('model');
  const field = 'mt-1 w-full h-10 px-3 rounded-[10px] bg-[color:var(--color-canvas-2)] border border-[color:var(--color-line)] focus:border-[color:var(--color-primary)] outline-none text-[15px] text-[color:var(--color-text-1)] placeholder:text-[color:var(--color-text-3)]';
  const Found = ({ k }: { k: Key }) => {
    const v = found(k);
    if (!v) return null;
    const shown = k === 'cls' ? vehicleClassLabel(lang, v) : k === 'fleet' ? `#${v}` : v;
    return (
      <button type="button" onClick={() => set(k, v)} className="mt-1 text-[11px] font-semibold text-[color:var(--color-primary)]">
        {t('Found automatically: {value}', { value: shown })}
      </button>
    );
  };

  return (
    <div className="opentb-scroll h-full overflow-y-auto pb-6">
      <PageHeader title={t('Add a registration plate')} subtitle={t('Find the vehicle, then type the number on its plate')} />
      <div className="max-w-md mx-auto px-4 pt-4 space-y-4">
        <div className="card p-4 space-y-3">
          <p className="text-[13px] leading-relaxed text-[color:var(--color-text-2)]">
            {t('Fill in what you know. A field fills itself in when only one answer fits the others.')}
          </p>
          <div className="grid grid-cols-2 gap-3">
            <label className="block">
              <span className="text-[12px] font-medium text-[color:var(--color-text-2)]">{t('Vehicle ID')}</span>
              <input value={c.fleet} onChange={(e) => set('fleet', e.target.value.replace(/\D/g, '').slice(0, 5))}
                inputMode="numeric" placeholder={found('fleet') ?? t('e.g. 4521')} className={field} />
              <Found k="fleet" />
            </label>
            <label className="block">
              <span className="text-[12px] font-medium text-[color:var(--color-text-2)]">{t('Line')}</span>
              <input value={c.line} onChange={(e) => set('line', e.target.value.slice(0, 8))} list="opentb-plate-lines"
                autoCapitalize="characters" placeholder={found('line') ?? t('e.g. 385')} className={field} />
              <datalist id="opentb-plate-lines">{lines.map(([v]) => <option key={v} value={v} />)}</datalist>
              <Found k="line" />
            </label>
            <label className="block">
              <span className="text-[12px] font-medium text-[color:var(--color-text-2)]">{t('Type')}</span>
              <select value={c.cls} onChange={(e) => set('cls', e.target.value)} className={field}>
                <option value="">{found('cls') ? vehicleClassLabel(lang, found('cls')!) : t('Any')}</option>
                {classes.map(([v, n]) => <option key={v} value={v}>{`${vehicleClassLabel(lang, v)} (${n})`}</option>)}
              </select>
              <Found k="cls" />
            </label>
            <label className="block">
              <span className="text-[12px] font-medium text-[color:var(--color-text-2)]">{t('Model')}</span>
              <select value={c.model} onChange={(e) => set('model', e.target.value)} className={field}>
                <option value="">{found('model') ?? t('Any')}</option>
                {models.map(([v, n]) => <option key={v} value={v}>{`${v} (${n})`}</option>)}
              </select>
              <Found k="model" />
            </label>
          </div>
          <div className="flex items-center justify-between gap-3">
            <label className="flex items-center gap-2 text-[13px] text-[color:var(--color-text-1)]">
              <input type="checkbox" checked={onlyMissing} onChange={(e) => { setOnlyMissing(e.target.checked); setPicked(null); }} />
              {t('Only vehicles without a plate')}
            </label>
            {(c.fleet || c.line || c.cls || c.model) && (
              <button type="button" onClick={() => { setC({ fleet: '', line: '', cls: '', model: '' }); setPicked(null); }}
                className="text-[13px] font-semibold text-[color:var(--color-primary)]">{t('Clear')}</button>
            )}
          </div>
        </div>

        {known && onlyMissing && (
          <p className="card p-3 text-[13px] text-[color:var(--color-text-2)]">
            {t('#{fleet} already has the plate {plate}.', { fleet: known.fleet, plate: known.plate! })}
          </p>
        )}

        <div className="card overflow-hidden">
          <p className="px-4 py-2.5 text-[12px] font-medium text-[color:var(--color-text-2)] border-b border-[color:var(--color-line)]">
            {failed ? t('Could not load the vehicles.')
              : !all ? t('Loading vehicles…')
              : matches.length === 0 ? t('No vehicle matches')
              : matches.length === 1 ? t('1 vehicle matches')
              : t('{n} vehicles match', { n: matches.length })}
            {matches.length > SHOWN && ` · ${t('showing the first {n}', { n: SHOWN })}`}
          </p>
          <ul className="divide-y divide-[color:var(--color-line)]">
            {matches.slice(0, SHOWN).map((v) => (
              <li key={v.fleet}>
                <button type="button" onClick={() => setPicked(picked === v.fleet ? null : v.fleet)}
                  aria-expanded={picked === v.fleet}
                  className="w-full px-4 py-2.5 flex items-center gap-3 text-left hover:bg-[color:var(--color-surface-2)]">
                  <span className="w-14 shrink-0 text-[15px] font-bold tabular-nums text-[color:var(--color-text-1)]">#{v.fleet}</span>
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-[13px] text-[color:var(--color-text-1)]">
                      {v.model ?? t('Unknown model')} · {vehicleClassLabel(lang, v.class)}
                    </span>
                    {v.line && (
                      <span className={`block text-[12px] ${v.live ? 'text-[color:var(--color-ok)]' : 'text-[color:var(--color-text-3)]'}`}>
                        {v.live ? t('now on line {line}', { line: v.line }) : t('last seen on line {line}', { line: v.line })}
                      </span>
                    )}
                  </span>
                  {v.plate ? <Plate text={v.plate} t={t} /> : <span className="shrink-0 text-[12px] text-[color:var(--color-text-3)]">{t('no plate yet')}</span>}
                </button>
                {picked === v.fleet && !v.plate && (
                  <ul className="px-3 pb-3">
                    <PlatePrompt fleet={v.fleet} t={t} label={t('Plate of #{fleet}:', { fleet: v.fleet })} />
                  </ul>
                )}
              </li>
            ))}
          </ul>
        </div>
      </div>
    </div>
  );
}
