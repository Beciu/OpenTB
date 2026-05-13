import { useState } from 'react';
import { postAcReport } from '../api';
import type { AcReportStatus } from '../types';
import { PageHeader } from '../components/PageHeader';

export function FaultyPage() {
  const [vehicle, setVehicle] = useState('');
  const [busy, setBusy] = useState<AcReportStatus | null>(null);
  const [feedback, setFeedback] = useState<{ kind: 'success' | 'error'; text: string } | null>(null);

  const submit = async (status: AcReportStatus) => {
    const v = vehicle.trim();
    if (!v) {
      setFeedback({ kind: 'error', text: 'Enter a vehicle ID first.' });
      return;
    }
    setBusy(status); setFeedback(null);
    try {
      const res = await postAcReport(v, status);
      setFeedback({
        kind: res.ok ? 'success' : 'error',
        text: res.ok
          ? (status === 'broken'
              ? 'Reported broken. Thanks!'
              : 'Confirmed working. Thanks!')
          : friendlyError(res.code),
      });
      if (res.ok) setVehicle('');
    } catch (err) {
      setFeedback({ kind: 'error', text: (err as Error).message });
    } finally {
      setBusy(null);
    }
  };

  return (
    <div className="natb-scroll h-full overflow-y-auto pb-6">
      <PageHeader
        title="Report AC status"
        subtitle="Help others know what to expect"
      />

      <div className="max-w-md mx-auto px-4 pt-4 space-y-4">
        <div className="card p-4">
          <p className="text-[13px] text-[color:var(--color-text-2)] leading-relaxed">
            Rode a vehicle whose AC was broken — or one that turned out to be
            working despite a previous report? Drop the fleet number here. The
            latest report wins, so confirmations and broken reports can flip
            each other freely.
          </p>
        </div>

        <div className="card p-4">
          <label className="block">
            <span className="text-[12px] font-medium text-[color:var(--color-text-2)]">
              Vehicle ID
            </span>
            <input
              value={vehicle}
              onChange={(e) => setVehicle(e.target.value.replace(/[^0-9]/g, ''))}
              inputMode="numeric"
              placeholder="e.g. 4521"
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

          <div className="grid grid-cols-2 gap-2 mt-3">
            <button
              onClick={() => submit('broken')}
              disabled={busy !== null || !vehicle.trim()}
              className="btn-primary py-2.5 desktop:py-2 text-[13px] desktop:text-[12px]"
            >
              {busy === 'broken' ? 'Submitting…' : 'Report broken'}
            </button>
            <button
              onClick={() => submit('functional')}
              disabled={busy !== null || !vehicle.trim()}
              className="btn-secondary py-2.5 desktop:py-2 text-[13px] desktop:text-[12px]"
            >
              {busy === 'functional' ? 'Submitting…' : 'Confirm working'}
            </button>
          </div>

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
      </div>
    </div>
  );
}

// Map the backend's UPPER_SNAKE error codes into readable text. The
// server's only validation failure on this surface is MALFORMED_REQUEST;
// the rest map to generic "try again" copy.
function friendlyError(code: string | null): string {
  switch (code) {
    case 'MALFORMED_REQUEST':
      return 'That doesn\'t look like a valid vehicle number.';
    case 'PAYLOAD_TOO_LARGE':
      return 'Request rejected (too large).';
    default:
      return 'Couldn\'t submit. Try again.';
  }
}
