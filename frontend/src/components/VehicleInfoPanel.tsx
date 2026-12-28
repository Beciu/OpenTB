// Vehicle detail panel, shared between the catalog map and the line
// detail page. Takes a minimal `vehicle` shape so both RouteVehicle
// and ApproachingVehicle structurally satisfy it.

import { useState } from 'react';
import { postAcReport } from '../api';
import type { AcStatus, EquipmentStatus, VehicleClass } from '../types';
import { useLang, useT, vehicleClassLabel, type Translate } from '../lib/i18n';
import { VehicleGlyph } from './VehicleGlyph';
import { friendlyError } from '../lib/reportError';
import { RefreshProgressBar } from './RefreshProgressBar';
import { AcIcon, acTone, toneColor } from './AcBadge';
import { useClimate, type ClimateKind } from '../lib/climate';
import { Sheet, type SheetFold } from './Sheet';
import { Plate } from './ArrivalsPanel';
import { Link } from 'react-router-dom';
import { clockTime, formatDistance, formatEta } from '../format';

// When and how far the vehicle is from the stop it was opened for: the
// same details as its card in the arrivals. Absent on the Lines tab.
export type VehicleArrival = {
  arriving_time: number | null;
  arriving_unix: number | null;
  distance_m: number | null;
  eta_source?: 'info_stb' | 'estimate';
  returning: boolean;
  // Standing at the start of the route; when it leaves is not known.
  waiting?: boolean;
  // Waiting: when the timetable has it leave.
  departing_unix?: number;
};

export type VehicleInfo = {
  fleet: string;
  model: string;
  class: VehicleClass;
  direction?: 0 | 1;
  passenger_sensor?: EquipmentStatus;
  on_board?: number | null;
  ac?: AcStatus;
  plate?: string;
  arrival?: VehicleArrival;
  // This vehicle is step-free (info.stb's per-vehicle flag); absent when not known.
  step_free?: boolean;
};

export function VehicleInfoPanel({
  vehicle,
  onClose,
  dataUpdatedAt,
  refreshMs,
  showDirection,
  line,
  ...fold
}: SheetFold & {
  vehicle: VehicleInfo;
  onClose: () => void;
  // Drives the refresh bar. Omit both to hide the bar.
  dataUpdatedAt?: number | null;
  refreshMs?: number;
  // Surface the per-vehicle direction row. Useful when the surrounding
  // context doesn't already pin direction (e.g. catalog map).
  showDirection?: boolean;
  // Line short-name ("104", "M5") for the "Line" row.
  line?: string;
}) {
  const t = useT();
  const lang = useLang();
  const climate = useClimate();
  return (
    <Sheet
      {...fold}
      title={`${vehicle.model || t('Unknown')} #${vehicle.fleet}`}
      showLabel={t('Show vehicle')}
      hideLabel={t('Minimise vehicle')}
      headerClassName="px-4 py-3 desktop:py-2 pb-[14px] desktop:pb-[12px] items-start gap-3"
      header={(
        <div className="min-w-0">
          <p className="text-[12px] desktop:text-[11px] text-[color:var(--color-text-3)]">{t('Vehicle')}</p>
          <h2 className="text-[18px] desktop:text-[16px] font-semibold capitalize truncate text-[color:var(--color-text-1)]">
            {vehicle.model || t('Unknown')}
          </h2>
          <p className="mt-0.5 text-[12px] desktop:text-[11px] text-[color:var(--color-text-2)] truncate">
            #{vehicle.fleet}
          </p>
        </div>
      )}
      actions={(
        <button
          onClick={onClose}
          aria-label={t('Close')}
          className="
            shrink-0
            w-11 h-11 desktop:w-9 desktop:h-9 rounded-full
            text-[color:var(--color-text-2)] hover:text-[color:var(--color-text-1)]
            hover:bg-[color:var(--color-surface)]
            flex items-center justify-center
          "
        >
          <CloseIcon />
        </button>
      )}
      headerExtra={dataUpdatedAt != null && refreshMs != null && (
        <RefreshProgressBar dataUpdatedAt={dataUpdatedAt} refreshMs={refreshMs} />
      )}
    >

      <div className="bg-[color:var(--color-canvas)] px-4 py-5 flex justify-center border-b border-[color:var(--color-line-soft)]">
        <VehicleGlyph model={vehicle.model} fleet={vehicle.fleet} cls={vehicle.class} bodyPx={28} />
      </div>

      <div className="px-4 py-3 space-y-3">
        <dl className="card p-3 divide-y divide-[color:var(--color-line-soft)]">
          {line && <Row label={t('Line')} value={line} />}
          <Row label={t('Model')} value={vehicle.model || t('Unknown')} />
          <Row label={t('Fleet number')} value={vehicle.fleet} mono />
          {vehicle.plate && <Row label={t('Registration plate')} value={<Plate text={vehicle.plate} t={t} />} />}
          {!vehicle.plate && (
            <Row
              label={t('Registration plate')}
              value={vehicle.fleet ? (
                <Link to={`/plates?fleet=${encodeURIComponent(vehicle.fleet)}`} className="font-semibold text-[color:var(--color-primary)] hover:underline">
                  {t('Unknown plate')} · {t('Add it')}
                </Link>
              ) : t('Unknown plate')}
            />
          )}
          <Row label={t('Type')} value={vehicleClassLabel(lang, vehicle.class)} />
          {(() => {
            // Every card states the same things; '—' where this view has no stop.
            const a = vehicle.arrival;
            const clock = a?.arriving_unix != null ? clockTime(a.arriving_unix) : null;
            const tag = a?.eta_source === 'estimate' ? ` · ${t(a.returning ? 'on its way back' : 'estimated')}` : '';
            const when = a?.waiting ? `${t('Waiting at the terminus')}${a.departing_unix != null ? ` · ${t('Scheduled')} ${clockTime(a.departing_unix)}` : ''}` : a && a.arriving_time != null ? `${t(formatEta(a.arriving_time, { compact: true }))}${clock ? ` (${clock})` : ''}${tag}` : '—';
            const dist = a?.distance_m != null
              ? (a.distance_m <= 30 ? t('At the stop') : t('{distance} away', { distance: lang === 'ro' ? formatDistance(a.distance_m).replace('.', ',') : formatDistance(a.distance_m) }))
              : '—';
            return (
              <>
                <Row label={t('Arrives')} value={when} />
                <Row label={t('Distance')} value={dist} />
              </>
            );
          })()}
          <Row
            label={t('Wheelchair accessible')}
            value={vehicle.step_free == null ? t('Unknown') : vehicle.step_free ? t('yes') : t('no')}
          />
          {showDirection && vehicle.direction != null && (
            <Row label={t('Direction')} value={vehicle.direction === 0 ? t('Tour') : t('Retour')} />
          )}
          {(() => {
            const { value, tone } = describePassengers(vehicle.passenger_sensor, vehicle.on_board, t);
            return <Row label={t('Passengers')} value={value} tone={tone} />;
          })()}
          {(() => {
            const tone = acTone(vehicle.ac);
            return (
              <Row
                label={climate === 'heat' ? t('Heating') : t('Air conditioning')}
                value={describeAc(vehicle.ac, climate, t)}
                color={toneColor(tone, climate)}
                icon={<AcIcon tone={tone} size={15} kind={climate} />}
              />
            );
          })()}
        </dl>

        {/* Only offer AC reporting when the vehicle is supposed to have one
            (heating: every vehicle has it). */}
        {(vehicle.ac === 'equipped' ||
          vehicle.ac === 'reported_functional' ||
          vehicle.ac === 'reported_broken') && (
          <AcReportControls vehicleNumber={vehicle.fleet} currentAc={vehicle.ac} kind={climate} />
        )}
      </div>
    </Sheet>
  );
}

// Distinct labels per state so community-confirmed reports read
// differently from spec-only ones. Colour and icon come from AcBadge.
function describeAc(ac: AcStatus | undefined, kind: ClimateKind, t: Translate): string {
  switch (ac) {
    case 'equipped':            return kind === 'heat' ? t('Has heating') : t('Has AC');
    case 'reported_functional': return t('Confirmed working');
    case 'reported_broken':     return t('Reported broken');
    case 'not_equipped':        return kind === 'heat' ? t('No heating') : t('No AC');
    case 'unknown':
    case undefined:
    default:                    return t('Unknown');
  }
}

// `equipped + null` (sensor present, not reporting) is distinct from
// `not_equipped` (no sensor at all).
function describePassengers(
  sensor: EquipmentStatus | undefined,
  onBoard: number | null | undefined,
  t: Translate,
): { value: string; tone?: 'ok' | 'danger' } {
  switch (sensor) {
    case 'equipped':
      return onBoard == null
        ? { value: t('Sensor offline') }
        : { value: String(onBoard) };
    case 'not_equipped': return { value: t('No sensor') };
    case 'unknown':
    case undefined:
    default:             return { value: t('Unknown') };
  }
}

// Server keeps "latest report wins", so users can flip a previously-
// reported state from here.
function AcReportControls({
  vehicleNumber, currentAc, kind,
}: {
  vehicleNumber: string;
  currentAc: AcStatus;
  kind: ClimateKind;
}) {
  const t = useT();
  const [busy, setBusy] = useState<'broken' | 'functional' | null>(null);
  const [feedback, setFeedback] = useState<{ kind: 'success' | 'error'; text: string } | null>(null);

  const submit = async (status: 'broken' | 'functional') => {
    setBusy(status);
    setFeedback(null);
    const res = await postAcReport(vehicleNumber, status, kind);
    setFeedback({
      kind: res.ok ? 'success' : 'error',
      text: res.ok
        ? (status === 'broken' ? t('Reported broken') : t('Confirmed working'))
        : friendlyError(res.code, t),
    });
    setBusy(null);
  };

  return (
    <div className="card p-3">
      <p className="text-[12px] text-[color:var(--color-text-2)]">
        {kind === 'heat'
          ? (currentAc === 'reported_broken'
              ? t('Was the heating actually broken on this trip?')
              : t('Was the heating actually working on this trip?'))
          : (currentAc === 'reported_broken'
              ? t('Was the AC actually broken on this trip?')
              : t('Was the AC actually working on this trip?'))}
      </p>
      <div className="grid grid-cols-2 gap-2 mt-2">
        <button
          onClick={() => submit('broken')}
          disabled={busy !== null}
          className="btn-secondary py-2 text-[12px]"
        >
          {busy === 'broken' ? t('Submitting…') : t('Report broken')}
        </button>
        <button
          onClick={() => submit('functional')}
          disabled={busy !== null}
          className="btn-secondary py-2 text-[12px]"
        >
          {busy === 'functional' ? t('Submitting…') : t('Confirm working')}
        </button>
      </div>
      {feedback && (
        <p
          role="status"
          className="mt-2 text-[11px]"
          style={{
            color: feedback.kind === 'success'
              ? 'var(--color-ok)'
              : 'var(--color-danger)',
          }}
        >
          {feedback.kind === 'success' ? '✓ ' : '✕ '}{feedback.text}
        </p>
      )}
    </div>
  );
}

function Row({
  label, value, mono, tone, color, icon,
}: {
  label: string;
  value: React.ReactNode;
  mono?: boolean;
  tone?: 'ok' | 'danger';
  // An explicit colour for the value, over `tone`.
  color?: string;
  icon?: React.ReactNode;
}) {
  const valueColor =
    tone === 'ok' ? 'text-[color:var(--color-ok)]' :
    tone === 'danger' ? 'text-[color:var(--color-danger)]' :
    'text-[color:var(--color-text-1)]';
  return (
    <div className="flex items-center justify-between gap-3 py-2 first:pt-0 last:pb-0">
      <dt className="text-[12px] text-[color:var(--color-text-2)]">{label}</dt>
      <dd
        className={`text-[14px] truncate flex items-center gap-1.5 ${color ? '' : valueColor} ${mono ? '[font-family:var(--font-mono)]' : ''}`}
        style={color ? { color } : undefined}
      >
        {icon}
        {value}
      </dd>
    </div>
  );
}

function CloseIcon() {
  return (
    <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor"
      strokeWidth="1.8" strokeLinecap="round" aria-hidden>
      <path d="M6 6l12 12M18 6 6 18" />
    </svg>
  );
}
