import { useEffect, useRef, useState, type ReactNode } from 'react';
import { Link } from 'react-router-dom';
import { fetchAcCounts, postAcReport, type AcCounts } from '../api';
import { useSettings } from '../store';
import type { AcReportStatus } from '../types';
import { PageHeader } from '../components/PageHeader';
import { AcSharingNotice } from '../components/AcSharingNotice';
import { AcReportList } from '../components/AcReportList';
import { DeviceNameDialog } from '../components/DeviceNameDialog';
import { VehicleGlyph } from '../components/VehicleGlyph';
import { useLang, useT, vehicleClassLabel, type Translate } from '../lib/i18n';
import { guessFromWatch, guessNearby, type VehicleGuess } from '../lib/acGuess';
import { cleanFleetInput, FLEET_MAX_DIGITS, useFleetInfo } from '../lib/fleetRules';
import { useClimate } from '../lib/climate';

// The AC tab. While it's cold (lib/climate) it's the heating tab: the
// same form, counters and lists, for heating reports.

export function FaultyPage() {
  const t = useT();
  const lang = useLang();
  const kind = useClimate();
  const heat = kind === 'heat';
  const [vehicle, setVehicle] = useState('');
  // The vehicle number filled in for you (lib/acGuess): first from the
  // stop you were watching or the line you were following, then, if location is allowed, confirmed or
  // corrected by the vehicle right next to you. Typing takes over.
  const [guess, setGuess] = useState<VehicleGuess | null>(null);
  const typed = useRef(false);
  useEffect(() => {
    const first = guessFromWatch();
    if (first) { setVehicle(first.fleet); setGuess(first); }
    let cancelled = false;
    guessNearby().then((near) => {
      if (cancelled || !near || typed.current) return;
      setVehicle(near.fleet);
      setGuess(near);
    });
    return () => { cancelled = true; };
  }, []);
  const fleetInfo = useFleetInfo(vehicle);
  const [helpOpen, setHelpOpen] = useState(false);
  const [busy, setBusy] = useState<AcReportStatus | null>(null);
  const [feedback, setFeedback] = useState<{ kind: 'success' | 'error'; text: string } | null>(null);
  // Reports sent from this device, and from everyone on this server.
  const deviceName = useSettings((s) => s.deviceName);
  const [counts, setCounts] = useState<AcCounts | null>(null);
  const loadCounts = () => { fetchAcCounts(kind).then(setCounts).catch(() => undefined); };
  const [renaming, setRenaming] = useState(false);
  // Which counter's reports are open: this device's, or the server's.
  const [listOpen, setListOpen] = useState<'device' | 'server' | null>(null);
  useEffect(loadCounts, [kind]);

  const submit = async (status: AcReportStatus) => {
    const v = vehicle.trim();
    if (!v) {
      setFeedback({ kind: 'error', text: t('Enter a vehicle ID first.') });
      return;
    }
    setBusy(status); setFeedback(null);
    try {
      const res = await postAcReport(v, status, kind);
      setFeedback({
        kind: res.ok ? 'success' : 'error',
        text: res.ok
          ? (status === 'broken'
              ? t('Reported broken. Thanks!')
              : t('Confirmed working. Thanks!'))
          : friendlyError(res.code, t),
      });
      if (res.ok) { setVehicle(''); loadCounts(); }
    } catch (err) {
      setFeedback({ kind: 'error', text: (err as Error).message });
    } finally {
      setBusy(null);
    }
  };

  return (
    <div className="opentb-scroll h-full overflow-y-auto pb-6">
      <PageHeader
        title={heat ? t('Report heating status') : t('Report AC status')}
        subtitle={heat ? t('Tell others if the heating works') : t('Tell others if the AC works')}
      />

      <div className="max-w-md mx-auto px-4 pt-4 space-y-4">
        <div className="card p-4">
          <p className="text-[13px] text-[color:var(--color-text-2)] leading-relaxed">
            {heat
              ? t('Is the heating broken, or working after all? Send the vehicle number. Each report is a vote, and the heating badge shows what most people said in the last few days.')
              : t('Is the AC broken, or working after all? Send the vehicle number. Each report is a vote, and the AC badge shows what most people said in the last few days.')}
          </p>
        </div>

        <div className="card p-4">
          {/* Reports go out under this device's name (DeviceNameDialog). */}
          <p className="mb-3 flex items-center gap-2 text-[12px] text-[color:var(--color-text-2)]">
            <span className="min-w-0 flex-1 truncate">
              {t('Sending as')} <span className="font-semibold text-[color:var(--color-text-1)]">{deviceName.trim()}</span>
            </span>
            <button
              type="button"
              onClick={() => setRenaming(true)}
              className="shrink-0 font-semibold text-[color:var(--color-primary)] hover:underline"
            >
              {t('Change')}
            </button>
          </p>
          {renaming && <DeviceNameDialog onClose={() => setRenaming(false)} />}
          <label className="block">
            <span className="text-[12px] font-medium text-[color:var(--color-text-2)]">
              {t('Vehicle ID')}
            </span>
            <input
              value={vehicle}
              onChange={(e) => { typed.current = true; setGuess(null); setVehicle(cleanFleetInput(e.target.value)); }}
              inputMode="numeric"
              maxLength={FLEET_MAX_DIGITS}
              placeholder={t('e.g. 4521')}
              disabled={busy !== null}
              className="
                mt-1.5 w-full
                bg-[color:var(--color-canvas-2)]
                border border-[color:var(--color-line)]
                focus:border-[color:var(--color-primary)]
                outline-none
                rounded-[12px]
                py-3 desktop:py-2 px-4
                text-[20px] desktop:text-[16px] font-bold tracking-tight text-[color:var(--color-text-1)]
                placeholder:text-[color:var(--color-text-3)] placeholder:font-normal
                disabled:opacity-60
                transition-colors
              "
            />
          </label>

          {guess && guess.fleet === vehicle && (
            <div role="status" className="mt-2 flex items-start gap-2 text-[12px] leading-snug text-[color:var(--color-text-2)]">
              <span className="flex-1">
                <em className="block mb-0.5 text-[13px] text-[color:var(--color-text-1)]">{t('Is this the right number?')}</em>
                {t(guess.how === 'near'
                  ? 'Filled in: {line} #{fleet} is next to you. Check the number inside the vehicle.'
                  : guess.how === 'line'
                    ? 'Filled in: {line} #{fleet} was next to you on the line you followed. Check the number inside the vehicle.'
                    : 'Filled in: {line} #{fleet} was coming to the stop you watched. Check the number inside the vehicle.',
                { line: `${vehicleClassLabel(lang, guess.cls)} ${guess.routeName}`, fleet: guess.fleet })}
              </span>
              <button
                type="button"
                onClick={() => { typed.current = true; setGuess(null); setVehicle(''); }}
                className="shrink-0 font-semibold text-[color:var(--color-primary)] hover:underline"
              >
                {t('Not this one')}
              </button>
            </div>
          )}

          {fleetInfo && !(guess && guess.fleet === vehicle) && (
            <p
              role="status"
              className="mt-2 text-[12px] leading-snug"
              style={{ color: fleetInfo.known ? 'var(--color-text-2)' : 'var(--color-text-3)' }}
            >
              {fleetInfo.known
                ? `✓ ${vehicleClassLabel(lang, fleetInfo.class)} ${fleetInfo.fleet} · ${fleetInfo.model}`
                : t('We don’t know vehicle {fleet}. Check the number; you can still send it.', { fleet: fleetInfo.fleet })}
            </p>
          )}

          <div className="grid grid-cols-2 gap-2 mt-3">
            <button
              onClick={() => submit('broken')}
              disabled={busy !== null || !vehicle.trim()}
              className="btn-report-broken py-2.5 desktop:py-2 text-[13px] desktop:text-[12px]"
            >
              {busy === 'broken' ? t('Submitting…') : t('Report broken')}
            </button>
            <button
              onClick={() => submit('functional')}
              disabled={busy !== null || !vehicle.trim()}
              className="btn-secondary btn-confirm-working py-2.5 desktop:py-2 text-[13px] desktop:text-[12px]"
            >
              {busy === 'functional' ? t('Submitting…') : t('Confirm working')}
            </button>
          </div>

          <button
            onClick={() => setHelpOpen((o) => !o)}
            aria-expanded={helpOpen}
            className="
              mt-3 w-full
              flex items-center justify-center gap-1.5
              text-[12px] font-medium
              text-[color:var(--color-text-2)] hover:text-[color:var(--color-text-1)]
              py-1.5
              transition-colors
            "
          >
            <HelpIcon />
            {helpOpen ? t('Hide') : t('Where do I find this number?')}
          </button>

          {helpOpen && <VehicleNumberHelp t={t} />}

          {feedback && (
            <p
              role="status"
              className="mt-3 text-[12px]"
              style={{
                color: feedback.kind === 'success'
                  ? 'var(--color-ok)'
                  : 'var(--color-danger)',
              }}
            >
              {feedback.kind === 'success' ? '✓ ' : '✕ '}
              {feedback.text}
            </p>
          )}
        </div>

        {counts && (
          <div className="grid grid-cols-2 gap-2" aria-label={heat ? t('Heating reports') : t('AC reports')}>
            {/* Each counter opens the reports it counts. */}
            <button
              type="button"
              onClick={() => setListOpen('device')}
              className="card px-3 py-2.5 text-left transition-colors hover:bg-[color:var(--color-surface-2)]"
            >
              <p className="text-[20px] font-bold tabular-nums leading-tight text-[color:var(--color-text-1)]">{(counts.device ?? 0).toLocaleString(lang)}</p>
              <p className="text-[11px] text-[color:var(--color-text-3)] break-words">{t('Reports from {name}', { name: deviceName.trim() })}</p>
              <CounterHint t={t} />
            </button>
            <button
              type="button"
              onClick={() => setListOpen('server')}
              className="card px-3 py-2.5 text-left transition-colors hover:bg-[color:var(--color-surface-2)]"
            >
              <p className="text-[20px] font-bold tabular-nums leading-tight text-[color:var(--color-text-1)]">{counts.server.toLocaleString(lang)}</p>
              <p className="text-[11px] text-[color:var(--color-text-3)]">{t('All reports on this server')}</p>
              <CounterHint t={t} />
            </button>
          </div>
        )}
        {/* Plates for any vehicle (pages/PlatesPage), next to the other reports about a vehicle. */}
        <Link to="/plates" className="card px-4 py-3 flex items-center justify-between gap-3 hover:bg-[color:var(--color-surface-2)]">
          <span className="text-[13px] text-[color:var(--color-text-2)]">{t('Know the plate of a vehicle with no plate in OpenTB?')}</span>
          <span className="shrink-0 text-[13px] font-semibold text-[color:var(--color-primary)]">{t('Add it')}</span>
        </Link>
        {/* Sharing with other OpenTB servers (backend services/acSync). */}
        {counts?.sharing && (
          <div className="grid grid-cols-2 gap-2" aria-label={heat ? t('Heating reports from other servers') : t('AC reports from other servers')}>
            <div className="card px-3 py-2.5">
              <p className="text-[20px] font-bold tabular-nums leading-tight text-[color:var(--color-text-1)]">{(counts.other_servers ?? 0).toLocaleString(lang)}</p>
              <p className="text-[11px] text-[color:var(--color-text-3)]">{t('Servers sharing with this one')}</p>
              {!!counts.other_pending && counts.other_pending_from && (
                <p className="mt-1 text-[11px] font-semibold text-[color:var(--color-warn,#E0A100)]">
                  {t('{n} waiting, counts from {date}', {
                    n: counts.other_pending,
                    date: new Intl.DateTimeFormat(lang === 'ro' ? 'ro-RO' : 'en-GB', {
                      day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit', timeZone: 'Europe/Bucharest',
                    }).format(new Date(counts.other_pending_from)),
                  })}
                </p>
              )}
            </div>
            <div className="card px-3 py-2.5">
              <p className="text-[20px] font-bold tabular-nums leading-tight text-[color:var(--color-text-1)]">{(counts.other_reports ?? 0).toLocaleString(lang)}</p>
              <p className="text-[11px] text-[color:var(--color-text-3)]">{t('Reports from other servers')}</p>
            </div>
          </div>
        )}
        {listOpen && (
          <AcReportList
            which={listOpen}
            kind={kind}
            title={listOpen === 'device' ? t('Reports from {name}', { name: deviceName.trim() }) : t('All reports on this server')}
            onClose={() => setListOpen(null)}
          />
        )}

        <AcSharingNotice />
      </div>
    </div>
  );
}

// The "tap to see them" line under a counter.
function CounterHint({ t }: { t: Translate }) {
  return (
    <p className="mt-1 flex items-center gap-1 text-[11px] font-semibold text-[color:var(--color-primary)]">
      {t('Tap to see them')}
      <svg width="10" height="10" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
        <path d="m9 6 6 6-6 6" />
      </svg>
    </p>
  );
}

// Where the fleet number is, in the order to look: the app first (next
// to the vehicle's picture), then the plate inside, then the outside.
function VehicleNumberHelp({ t }: { t: Translate }) {
  const steps: Array<[string, ReactNode]> = [
    [t('In the app'), (
      <span className="inline-flex items-center gap-1.5">
        <VehicleGlyph model="Otokar Kent 12m" cls="bus" bodyPx={10} />
        <span className="font-semibold text-[color:var(--color-text-1)]">#4521</span>
        <span>{t('next to the picture')}</span>
      </span>
    )],
    [t('Inside'), t('above the driver or by the doors')],
    [t('Outside'), t('by the front door and on the back')],
  ];
  return (
    <div className="mt-2 rounded-[12px] bg-[color:var(--color-canvas-2)] border border-[color:var(--color-line)] p-3">
      <ol className="space-y-1.5 text-[12px] text-[color:var(--color-text-2)] leading-snug">
        {steps.map(([where, what], i) => (
          <li key={i} className="flex items-center gap-2">
            <span className="shrink-0 w-5 h-5 rounded-full bg-[color:var(--color-primary)] text-[color:var(--color-primary-ink)] text-[11px] font-bold flex items-center justify-center">{i + 1}</span>
            <span className="shrink-0 font-semibold text-[color:var(--color-text-1)]">{where}:</span>
            <span className="min-w-0">{what}</span>
          </li>
        ))}
      </ol>
      <p className="mt-2 text-[11px] text-[color:var(--color-text-3)]">{t('Not the plate, not the line.')}</p>
    </div>
  );
}


// Map the backend's UPPER_SNAKE error codes into readable text: a bad
// number, a device without a name, the daily caps (per device: 2 reports
// about one vehicle, 20 in all); the rest map to generic "try again" copy.
function friendlyError(code: string | null, t: Translate): string {
  switch (code) {
    case 'MALFORMED_REQUEST':
      return t('That doesn\'t look like a valid vehicle number.');
    case 'NAME_REQUIRED':
    case 'DEVICE_REQUIRED':
      return t('This device needs a name to send reports.');
    case 'VEHICLE_DAILY_LIMIT':
      return t('You’ve reported this vehicle twice today. Try again tomorrow.');
    case 'REPORTING_BLOCKED':
      return t('An admin stopped reports from this device. The rest of the app still works.');
    case 'DAILY_LIMIT':
      return t('You’ve sent 20 reports today, the daily limit. Try again tomorrow.');
    case 'PAYLOAD_TOO_LARGE':
      return t('Request rejected (too large).');
    default:
      return t('Couldn\'t submit. Try again.');
  }
}

function HelpIcon() {
  return (
    <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor"
      strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
      <circle cx="12" cy="12" r="9" />
      <path d="M9.6 9.4a2.5 2.5 0 1 1 3.3 2.4c-.6.2-.9.8-.9 1.4v.4" />
      <path d="M12 17h.01" />
    </svg>
  );
}
