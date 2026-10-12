import { useEffect, useRef, useState } from 'react';
import { fetchAcCounts, postAcReport } from '../api';
import { useSettings } from '../store';
import type { AcReportStatus } from '../types';
import { PageHeader } from '../components/PageHeader';
import { AcSharingNotice } from '../components/AcSharingNotice';
import { AcReportList } from '../components/AcReportList';
import { useLang, useT, vehicleClassLabel, type Translate } from '../lib/i18n';
import { guessFromWatch, guessNearby, type VehicleGuess } from '../lib/acGuess';
import { cleanFleetInput, FLEET_MAX_DIGITS, useFleetInfo } from '../lib/fleetRules';

export function FaultyPage() {
  const t = useT();
  const lang = useLang();
  const [vehicle, setVehicle] = useState('');
  // The vehicle number filled in for you (lib/acGuess): first from the
  // stop you were watching, then, if location is allowed, confirmed or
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
  // Reports sent under this device's name, and from everyone on this server.
  const deviceName = useSettings((s) => s.deviceName);
  const [counts, setCounts] = useState<{ device: number | null; server: number } | null>(null);
  const loadCounts = () => { fetchAcCounts(useSettings.getState().deviceName).then(setCounts).catch(() => undefined); };
  // Which counter's reports are open: this device's, or the server's.
  const [listOpen, setListOpen] = useState<'device' | 'server' | null>(null);
  useEffect(() => {
    const id = setTimeout(loadCounts, 400);
    return () => clearTimeout(id);
  }, [deviceName]);

  const submit = async (status: AcReportStatus) => {
    const v = vehicle.trim();
    if (!v) {
      setFeedback({ kind: 'error', text: t('Enter a vehicle ID first.') });
      return;
    }
    setBusy(status); setFeedback(null);
    try {
      const res = await postAcReport(v, status);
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
        title={t('Report AC status')}
        subtitle={t('Help others know what to expect')}
      />

      <div className="max-w-md mx-auto px-4 pt-4 space-y-4">
        <div className="card p-4">
          <p className="text-[13px] text-[color:var(--color-text-2)] leading-relaxed">
            {t(
              'Rode a vehicle with broken AC, or one that turned out to be working ' +
              'despite an earlier report? Drop the fleet number here. Each report ' +
              'is a vote: the AC badge follows what most people said in the last ' +
              'few days, newer reports count more, and each person counts once ' +
              'per vehicle.',
            )}
          </p>
        </div>

        <div className="card p-4">
          <label className="block mb-3">
            <span className="text-[12px] font-medium text-[color:var(--color-text-2)]">
              {t('Your device’s name')}
            </span>
            <input
              value={deviceName}
              onChange={(e) => useSettings.getState().setDeviceName(e.target.value)}
              placeholder={t('e.g. Andrei’s phone')}
              maxLength={40}
              autoComplete="off"
              disabled={busy !== null}
              className="
                mt-1.5 w-full
                bg-[color:var(--color-canvas-2)]
                border border-[color:var(--color-line)]
                focus:border-[color:var(--color-primary)]
                outline-none rounded-[12px]
                py-2.5 desktop:py-2 px-4
                text-[15px] desktop:text-[14px] text-[color:var(--color-text-1)]
                placeholder:text-[color:var(--color-text-3)]
                disabled:opacity-60 transition-colors
              "
            />
          </label>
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
                <em className="block mb-0.5 text-[13px] text-[color:var(--color-text-1)]">{t('Is this the right vehicle number?')}</em>
                {t(guess.how === 'near'
                  ? 'Filled in for you: {line} #{fleet} is right next to you. Check it matches the number inside the vehicle.'
                  : 'Filled in for you: {line} #{fleet} was arriving at the stop you were watching. Check it matches the number inside the vehicle.',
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
                : t('We don’t know a vehicle numbered {fleet}. Check the number; you can still report it.', { fleet: fleetInfo.fleet })}
            </p>
          )}

          {!deviceName.trim() && (
            <p className="mt-3 text-[12px] text-[color:var(--color-text-3)]">{t('Type your device’s name above to send a report.')}</p>
          )}
          <div className="grid grid-cols-2 gap-2 mt-3">
            <button
              onClick={() => submit('broken')}
              disabled={busy !== null || !vehicle.trim() || !deviceName.trim()}
              className="btn-report-broken py-2.5 desktop:py-2 text-[13px] desktop:text-[12px]"
            >
              {busy === 'broken' ? t('Submitting…') : t('Report broken')}
            </button>
            <button
              onClick={() => submit('functional')}
              disabled={busy !== null || !vehicle.trim() || !deviceName.trim()}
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
          <div className="grid grid-cols-2 gap-2" aria-label={t('AC reports')}>
            {/* Each counter opens the reports it counts. */}
            <button
              type="button"
              onClick={() => setListOpen('device')}
              disabled={counts.device == null}
              className="card px-3 py-2.5 text-left transition-colors enabled:hover:bg-[color:var(--color-surface-2)] disabled:cursor-default"
            >
              <p className="text-[20px] font-bold tabular-nums leading-tight text-[color:var(--color-text-1)]">{counts.device == null ? '—' : counts.device.toLocaleString(lang)}</p>
              <p className="text-[11px] text-[color:var(--color-text-3)]">
                {counts.device == null ? t('Type your device’s name to see its reports') : t('Reports from {name}', { name: deviceName.trim() })}
              </p>
              {counts.device != null && <CounterHint t={t} />}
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
        {listOpen && (
          <AcReportList
            device={listOpen === 'device' ? deviceName.trim() : null}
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

// Where the fleet number lives on a Bucharest vehicle. Deliberately
// hedged ("usually", "many"): the placement varies by model and the app
// can't know which vehicle someone boarded.
function VehicleNumberHelp({ t }: { t: Translate }) {
  return (
    <div className="mt-2 rounded-[12px] bg-[color:var(--color-canvas-2)] border border-[color:var(--color-line)] p-3 space-y-3">
      <section>
        <h3 className="text-[12px] font-semibold text-[color:var(--color-text-1)]">
          {t('On board')}
        </h3>
        <ul className="mt-1 space-y-1 text-[12px] text-[color:var(--color-text-2)] leading-relaxed">
          <li>{t('Look above the driver\u2019s cab, or on the panel beside the front door. The fleet number is usually printed on a small plate there.')}</li>
          <li>{t('Many vehicles repeat it on a sticker above the doors or next to the ticket validators.')}</li>
        </ul>
      </section>
      <section>
        <h3 className="text-[12px] font-semibold text-[color:var(--color-text-1)]">
          {t('From outside')}
        </h3>
        <ul className="mt-1 space-y-1 text-[12px] text-[color:var(--color-text-2)] leading-relaxed">
          <li>{t('It is painted beside the front door and on the back of the vehicle, so you can also read it before boarding.')}</li>
        </ul>
      </section>
      <p className="text-[11px] text-[color:var(--color-text-3)] leading-relaxed">
        {t('Three to five digits, like 4521. It is not the registration plate, and not the line number on the front display.')}
      </p>
    </div>
  );
}


// Map the backend's UPPER_SNAKE error codes into readable text. The
// server's only validation failure on this surface is MALFORMED_REQUEST;
// the rest map to generic "try again" copy.
function friendlyError(code: string | null, t: Translate): string {
  switch (code) {
    case 'MALFORMED_REQUEST':
      return t('That doesn\'t look like a valid vehicle number.');
    case 'NAME_REQUIRED':
      return t('Type your device’s name above to send a report.');
    case 'TOO_MANY_REPORTS':
      return t('That\'s a lot of reports for one hour. Try again later.');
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
