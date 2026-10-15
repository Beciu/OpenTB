import { useEffect, useState, type ReactNode } from 'react';
import { Link } from 'react-router-dom';
import { fetchRoutes, fetchStops } from '../api';
import { oneEntryPerLine } from '../lib/lineGroups';
import { STOP_NOTIFY_DEFAULT, useSettings, type NotifyMode, type StopNotify } from '../store';
import { useFavourites } from '../lib/favourites';
import { enablePush, pushSupported, resetAndTestPush, sendTestPush, type TestResult } from '../lib/push';
import { isAndroidApp } from '../lib/androidApp';
import { useLang, useT, vehicleClassLabel, type Translate } from '../lib/i18n';

// Settings → Notifications (lib/push). A general setting (everything /
// problems only / off, plus route changes) and, behind two ☰ buttons,
// the same two settings for each favourite stop and for each line
// followed with the bell on the Lines tab, each starting as "same as
// general".

function Select<V extends string>({ value, onChange, options, label }: {
  value: V; onChange: (v: V) => void; options: Array<{ value: V; label: string }>; label: string;
}) {
  return (
    <select
      value={value}
      aria-label={label}
      onChange={(e) => onChange(e.target.value as V)}
      className="
        max-w-[11rem] rounded-full px-3 py-1.5 text-[13px] font-medium
        bg-[color:var(--color-canvas-2)] text-[color:var(--color-text-1)]
        border border-[color:var(--color-line)] focus:border-[color:var(--color-primary)] outline-none
      "
    >
      {options.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
    </select>
  );
}

const modeOptions = (t: Translate) => [
  { value: 'all' as const, label: t('Everything') },
  { value: 'problems' as const, label: t('Problems only') },
  { value: 'off' as const, label: t('Off') },
];

type Item = { id: string; title: string; subtitle?: string; prefs: StopNotify };

// One ☰ list: a button that opens the followed stops or lines, each with
// its own two drop-downs.
function EachList({ title, count, empty, items, onOpen, onMode, onRouteChanges, extra }: {
  title: string;
  count: string;
  empty: ReactNode;
  items: Item[];
  onOpen: () => void;
  onMode: (id: string, m: NotifyMode | 'default') => void;
  onRouteChanges: (id: string, v: boolean | 'default') => void;
  extra?: (id: string) => ReactNode;
}) {
  const t = useT();
  const [open, setOpen] = useState(false);
  return (
    <div className="px-4 py-3 desktop:py-2">
      <button
        type="button"
        onClick={() => { if (!open) onOpen(); setOpen((o) => !o); }}
        aria-expanded={open}
        className="w-full flex items-center gap-3 text-left"
      >
        <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden className="shrink-0 text-[color:var(--color-text-2)]">
          <path d="M4 7h16M4 12h16M4 17h16" />
        </svg>
        <span className="flex-1 min-w-0">
          <span className="block text-[14px] desktop:text-[13px] text-[color:var(--color-text-1)]">{title}</span>
          <span className="block mt-0.5 text-[12px] desktop:text-[11px] text-[color:var(--color-text-3)]">{count}</span>
        </span>
      </button>
      {open && (
        <ul className="mt-3 space-y-2">
          {items.length === 0 && <li className="text-[12px] text-[color:var(--color-text-3)]">{empty}</li>}
          {items.map((it) => (
            <li key={it.id} className="rounded-[12px] border border-[color:var(--color-line)] px-3 py-2.5 space-y-2">
              <div className="flex items-start gap-2">
                <p className="flex-1 min-w-0 text-[13px] font-semibold text-[color:var(--color-text-1)]">
                  {it.title}
                  {it.subtitle && <span className="font-normal text-[color:var(--color-text-3)]"> · {it.subtitle}</span>}
                </p>
                {extra?.(it.id)}
              </div>
              <div className="flex flex-wrap items-center justify-between gap-2 text-[12px] text-[color:var(--color-text-2)]">
                <span>{t('Notifications')}</span>
                <Select<NotifyMode | 'default'>
                  value={it.prefs.mode}
                  onChange={(m) => onMode(it.id, m)}
                  options={[{ value: 'default', label: t('Same as general') }, ...modeOptions(t)]}
                  label={t('Notifications')}
                />
              </div>
              <div className="flex flex-wrap items-center justify-between gap-2 text-[12px] text-[color:var(--color-text-2)]">
                <span>{t('Route changes')}</span>
                <Select<'default' | 'on' | 'off'>
                  value={it.prefs.routeChanges === 'default' ? 'default' : it.prefs.routeChanges ? 'on' : 'off'}
                  onChange={(v) => onRouteChanges(it.id, v === 'default' ? 'default' : v === 'on')}
                  options={[
                    { value: 'default', label: t('Same as general') },
                    { value: 'on', label: t('On') },
                    { value: 'off', label: t('Off') },
                  ]}
                  label={t('Route changes')}
                />
              </div>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

export function NotificationSettings({ Row, Toggle }: {
  Row: (p: { title: string; description?: string; note?: string; children: ReactNode }) => ReactNode;
  Toggle: (p: { value: boolean; onChange: (v: boolean) => void }) => ReactNode;
}) {
  const t = useT();
  const lang = useLang();
  const mode = useSettings((s) => s.notifyMode);
  const routeChanges = useSettings((s) => s.notifyRouteChanges);
  const stopsPrefs = useSettings((s) => s.notifyStops);
  const linesPrefs = useSettings((s) => s.notifyLines);
  const { setNotifyMode, setNotifyRouteChanges, setStopNotify, setLineNotify, unfollowLine } = useSettings.getState();
  const favourites = useFavourites((s) => s.ids);
  const lineIds = Object.keys(linesPrefs);
  const [note, setNote] = useState<string | null>(null);
  // The test button's result, shown under it.
  const [test, setTest] = useState<TestResult | { kind: 'sending' } | null>(null);
  const [stopNames, setStopNames] = useState<Map<string, { name: string; desc?: string }>>(new Map());
  const [lineNames, setLineNames] = useState<Map<string, { name: string; cls: string; long: string }>>(new Map());
  const [wantStops, setWantStops] = useState(false);
  const [wantLines, setWantLines] = useState(false);

  useEffect(() => {
    if (!wantStops || stopNames.size > 0) return;
    fetchStops().then((all) => setStopNames(new Map(all.map((s) => [s.stop_id, { name: s.stop_name, desc: s.stop_desc }])))).catch(() => undefined);
  }, [wantStops, stopNames.size]);
  useEffect(() => {
    if (!wantLines || lineNames.size > 0) return;
    fetchRoutes().then((all) => setLineNames(new Map([...all, ...oneEntryPerLine(all)].map((r) => [r.route_id, { name: r.route_short_name, cls: r.class, long: r.route_long_name }])))).catch(() => undefined);
  }, [wantLines, lineNames.size]);

  const supported = pushSupported();
  const unsupportedNote = t('This browser cannot show notifications.');
  // The Android app asks Android itself; there is no browser permission.
  const blocked = supported && !isAndroidApp() && Notification.permission === 'denied';

  // In the Android app the messages speak of the app and the phone, not a
  // browser.
  const app = isAndroidApp();
  const deniedNote = app
    ? t('Notifications are blocked for OpenTB. Allow them in your phone’s settings, under Apps › OpenTB › Notifications.')
    : t('Notifications are blocked for OpenTB. Allow them in your browser or phone settings.');

  // Turning anything on needs the browser's permission and a subscription.
  const turnOn = async (apply: () => void) => {
    const res = await enablePush();
    if (res === 'ok') { apply(); setNote(null); return; }
    setNote(res === 'denied' ? deniedNote
      : res === 'unsupported' ? unsupportedNote
      : t('Could not turn notifications on. Try again in a moment.'));
  };
  const pickGeneral = (m: NotifyMode) => (m === 'off' ? setNotifyMode('off') : turnOn(() => setNotifyMode(m)));
  const pick = (set: (id: string, n: Partial<StopNotify>) => void) => (id: string, m: NotifyMode | 'default') => {
    const effective = m === 'default' ? mode : m;
    if (effective === 'off') set(id, { mode: m });
    else turnOn(() => set(id, { mode: m }));
  };

  const stopItems: Item[] = favourites.map((id) => ({
    id,
    title: stopNames.get(id)?.name ?? t('Stop {id}', { id }),
    subtitle: stopNames.get(id)?.desc,
    prefs: { ...STOP_NOTIFY_DEFAULT, ...stopsPrefs[id] },
  }));
  const lineItems: Item[] = lineIds.map((id) => {
    const l = lineNames.get(id);
    return {
      id,
      title: l ? `${vehicleClassLabel(lang, l.cls)} ${l.name}` : t('Line {id}', { id }),
      subtitle: l?.long,
      prefs: { ...STOP_NOTIFY_DEFAULT, ...linesPrefs[id] },
    };
  });

  return (
    <>
      <Row
        title={t('Stops and lines')}
        description={t('A notification when one of your lines, or a line serving one of your favourite stops, is blocked or diverted, and when it runs normally again. Problems only leaves out the all-clear.')}
        note={note ?? (!supported ? unsupportedNote : blocked ? deniedNote : undefined)}
      >
        <Select<NotifyMode> value={mode} onChange={pickGeneral} options={modeOptions(t)} label={t('Stops and lines')} />
      </Row>
      <Row
        title={t('Route changes')}
        description={t('Also tell me about new routes, event diversions and other changes on those lines.')}
      >
        <Toggle value={routeChanges} onChange={setNotifyRouteChanges} />
      </Row>
      <EachList
        title={t('Each stop')}
        count={t('{n} favourite stops, each with its own settings', { n: favourites.length })}
        empty={t('Star a stop on the map to choose its notifications here.')}
        items={stopItems}
        onOpen={() => setWantStops(true)}
        onMode={pick(setStopNotify)}
        onRouteChanges={(id, v) => setStopNotify(id, { routeChanges: v })}
      />
      <EachList
        title={t('Each line')}
        count={t('{n} followed lines, each with its own settings', { n: lineIds.length })}
        empty={<>{t('Tap the bell on a line in the Lines tab to follow it here.')} <Link to="/lines" className="font-semibold text-[color:var(--color-primary)] hover:underline">{t('Open Lines')}</Link></>}
        items={lineItems}
        onOpen={() => setWantLines(true)}
        onMode={pick(setLineNotify)}
        onRouteChanges={(id, v) => setLineNotify(id, { routeChanges: v })}
        extra={(id) => (
          <button
            type="button"
            onClick={() => unfollowLine(id)}
            className="shrink-0 text-[12px] font-semibold text-[color:var(--color-text-3)] hover:text-[color:var(--color-danger)]"
          >
            {t('Unfollow')}
          </button>
        )}
      />
      <div className="px-4 py-3 desktop:py-2 space-y-2">
        {supported && !blocked && (
          <div className="space-y-1.5">
            <button
              type="button"
              disabled={test?.kind === 'sending'}
              onClick={async () => {
                setTest({ kind: 'sending' });
                setTest(await sendTestPush().catch((): TestResult => ({ kind: 'failed' })));
              }}
              className="btn-secondary px-3 py-1.5 text-[12px]"
            >
              {test?.kind === 'sending' ? t('Sending… (up to 15 s)') : t('Send a test')}
            </button>
            {test && test.kind !== 'sending' && (
              <p role="status" className="text-[12px] leading-snug" style={{ color: test.kind === 'shown' ? 'var(--color-ok)' : 'var(--color-danger)' }}>
                {test.kind === 'shown' && app
                  ? t('The test was sent to the app and should show up in a few seconds. If you can’t see it, check that notifications for OpenTB are allowed in your phone’s settings and Do Not Disturb is off.')
                  : test.kind === 'shown'
                  ? t('Your browser received the test and created the notification. If you can’t see it, your system is hiding it: check that notifications for your browser are allowed in your system settings and Do Not Disturb is off.')
                  : test.kind === 'hidden'
                    ? t('Your browser received the test but didn’t keep the notification. Notifications are probably paused in the browser: in Firefox, open Settings, search for “notifications” and make sure they aren’t paused, or restart Firefox.')
                  : test.kind === 'show-error'
                    ? t('Your browser received the test but refused to show it: {error}', { error: test.error })
                  : test.kind === 'not-received'
                    ? t('The server sent the test, but it never reached this browser. Press the button below to give this browser a fresh notification address and test again.')
                  : test.kind === 'denied'
                    ? deniedNote
                    : test.kind === 'unsupported'
                      ? t('This browser cannot show notifications.')
                      : t('Could not turn notifications on. Try again in a moment.')}
              </p>
            )}
            {(test?.kind === 'not-received' || test?.kind === 'hidden') && (
              <button
                type="button"
                onClick={async () => {
                  setTest({ kind: 'sending' });
                  setTest(await resetAndTestPush().catch((): TestResult => ({ kind: 'failed' })));
                }}
                className="btn-primary px-3 py-1.5 text-[12px]"
              >
                {t('Reset notifications and try again')}
              </button>
            )}
          </div>
        )}
        <p className="text-[11px] leading-relaxed text-[color:var(--color-text-3)]">
          {t('No account. To reach you when the app is closed, our server keeps only an anonymous push address and these choices, and forgets them when you turn notifications off. On iPhone, add OpenTB to your Home Screen first.')}
        </p>
      </div>
    </>
  );
}
