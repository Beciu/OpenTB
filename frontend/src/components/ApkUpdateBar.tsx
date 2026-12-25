import { apkLater, installApk, useApkUpdate } from '../lib/apkUpdate';
import { useAccess } from '../lib/access';
import { useT } from '../lib/i18n';
import { useSettings } from '../store';

// In the Android app, when its server has a newer APK (lib/apkUpdate): a
// slim bar in the layout, above the tabs, so it covers nothing.
export function ApkUpdateBar() {
  const t = useT();
  const { bar, offer } = useApkUpdate();
  const named = useSettings((s) => s.deviceNameConfirmed);
  const allowed = useAccess((s) => s.access === 'ok');
  if (!bar || !offer || !named || !allowed) return null;
  return (
    <section
      aria-label={t('Update available')}
      className="shrink-0 z-30 border-t border-[color:var(--color-line)] bg-[color:var(--color-canvas-2)]"
    >
      <div className="max-w-3xl mx-auto flex items-center gap-2 pl-4 pr-2 py-1.5">
        <svg aria-hidden width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="var(--color-primary-text)" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" className="shrink-0">
          <path d="M12 3v12M7 10.5l5 5 5-5M5 20h14" />
        </svg>
        <p role="status" className="min-w-0 flex-1 leading-tight">
          <span className="block text-[13px] font-semibold text-[color:var(--color-text-1)]">{t('Update available')}</span>
          <span className="block text-[12px] text-[color:var(--color-text-2)] tabular-nums">
            {offer.sizeMb ? t('OpenTB {v}, about {mb} MB', { v: offer.latest, mb: offer.sizeMb }) : `OpenTB ${offer.latest}`}
          </span>
        </p>
        <button type="button" onClick={apkLater} className="shrink-0 min-h-[44px] px-2.5 text-[13px] font-semibold text-[color:var(--color-text-2)] hover:text-[color:var(--color-text-1)]">
          {t('Later')}
        </button>
        <button type="button" onClick={installApk} className="btn-primary shrink-0 min-h-[40px] px-3.5 text-[13px]">
          {t('Update')}
        </button>
      </div>
    </section>
  );
}
