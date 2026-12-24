import { useEffect, useState } from 'react';
import { fetchMotionRatings, type MotionRatings } from '../api';
import { useLocale, useT } from '../lib/i18n';

// Settings → Vehicle movement ratings, for admins: the scores people gave
// the new vehicle movement (components/MotionRating), backend routes/motionRatings.

export function MotionRatingsAdmin() {
  const t = useT();
  const locale = useLocale();
  const [data, setData] = useState<MotionRatings | null>(null);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    const c = new AbortController();
    fetchMotionRatings(c.signal).then(setData).catch(() => !c.signal.aborted && setFailed(true));
    return () => c.abort();
  }, []);
  const note = 'px-1 text-[13px] leading-snug text-[color:var(--color-text-3)]';
  if (!data) return <p className={note}>{failed ? t('Couldn’t load the ratings. Try again later.') : t('Loading…')}</p>;

  const answers = (n: number) => t(n === 1 ? '{n} answer' : '{n} answers', { n });
  const when = new Intl.DateTimeFormat(locale, { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit', timeZone: 'Europe/Bucharest' });
  const most = Math.max(1, ...data.counts);
  return (
    <div className="space-y-4">
      <p className={note}>
        {t('After 20 minutes of use, OpenTB asks how accurate and useful the new movement is compared with before. 1 is much worse, 5 is much better.')}
      </p>
      {data.average == null ? <p className={note}>{t('No answers yet.')}</p> : (
        <>
          <section className="card px-4 py-4 flex items-center gap-5" aria-label={t('Average score')}>
            <div className="shrink-0 text-center">
              <p className="text-[44px] font-extrabold leading-none text-[color:var(--color-text-1)]">
                {data.average.toLocaleString(locale, { minimumFractionDigits: 1, maximumFractionDigits: 1 })}
              </p>
              <p className="mt-1.5 text-[12px] text-[color:var(--color-text-2)]">{t('out of 5')}</p>
              <p className="text-[12px] text-[color:var(--color-text-2)]">{answers(data.total)}</p>
            </div>
            <ul className="flex-1 min-w-0 space-y-1.5">
              {[5, 4, 3, 2, 1].map((score) => {
                const n = data.counts[score - 1];
                return (
                  <li key={score} className="flex items-center gap-2.5 text-[13px] tabular-nums"
                    title={`${t('{n} out of 5', { n: score })}: ${answers(n)}, ${Math.round((n / data.total) * 100)}%`}>
                    <span className="w-3 text-right font-semibold text-[color:var(--color-text-2)]">{score}</span>
                    <span className="flex-1 h-3 rounded-r-[4px] bg-[color:var(--color-canvas-2)]">
                      {n > 0 && <span className="block h-full min-w-[4px] rounded-r-[4px] bg-[color:var(--color-primary)]" style={{ width: `${(n / most) * 100}%` }} />}
                    </span>
                    <span className="w-8 text-right text-[color:var(--color-text-1)]">{n}</span>
                  </li>
                );
              })}
            </ul>
          </section>
          <section className="card divide-y divide-[color:var(--color-line-soft)]" aria-label={t('Answers')}>
            {data.items.map((r) => (
              <div key={r.device_id} className="flex items-center gap-3 px-4 py-2.5">
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-[14px] text-[color:var(--color-text-1)]">
                    {r.device_name ?? t('Unnamed device ({id})', { id: r.device_id.slice(-6) })}
                  </span>
                  <span className="block text-[12px] text-[color:var(--color-text-3)]">{when.format(new Date(r.at))}{r.app && ` · ${r.app}`}</span>
                </span>
                <span className="shrink-0 w-9 h-9 grid place-items-center rounded-full bg-[color:var(--color-primary-soft)] text-[15px] font-bold text-[color:var(--color-text-1)]"
                  aria-label={t('{n} out of 5', { n: r.score })}>
                  {r.score}
                </span>
              </div>
            ))}
          </section>
        </>
      )}
    </div>
  );
}
