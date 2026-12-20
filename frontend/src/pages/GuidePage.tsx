import { Link } from 'react-router-dom';
import { PageHeader } from '../components/PageHeader';
import { Step, Tip, Tips, type TipIcon } from '../components/OnBoardGuide';
import { useLang, useT, type Translate } from '../lib/i18n';

// "Beyond InfoTB": a tour of what OpenTB does that STB's own app does
// not (route planning, one line's live positions, favourite lines, sales
// points and service alerts are InfoTB's already), told like the
// on-board ticket guide: a screenshot, numbered steps, then dashed tips.
// The screenshots are real ones, per language, in public/tour/<lang>/
// (made with the session's headless-browser tooling: a phone at 3x, the
// full phone width, taken once each screen had finished loading).

type Section = {
  id: string;
  title: string;
  shot: string;
  steps: string[];
  tips?: Array<{ icon: TipIcon; text: string }>;
};

function sections(t: Translate): Section[] {
  return [
    {
      id: 'approach',
      title: t('Vehicles coming to your stop'),
      shot: 'approach',
      steps: [
        t('Tap a stop on the map, or find it with the search.'),
        t('The vehicles on their way there show up on the map, each with the stretch of route it still has to drive.'),
        t('The map follows them as they come. Move it yourself and it stays where you put it.'),
        t('Each vehicle, and its route, carries its line number; lines of one colour get different shades.'),
      ],
      tips: [
        { icon: 'info', text: t('Tap a vehicle on the map to see its details.') },
        { icon: 'info', text: t('Settings, Arrivals: turn this off, or pick how many vehicles per line to show.') },
      ],
    },
    {
      id: 'vehicle',
      title: t('Know your vehicle before it arrives'),
      shot: 'vehicle',
      steps: [
        t('Every live arrival shows the vehicle: its model, fleet number, plate and how far away it is.'),
        t('The snowflake tells you about its air conditioning: has AC, no AC, or confirmed working or reported broken by other riders.'),
        t('The person icon shows how many passengers are on board, on vehicles that count them.'),
      ],
      tips: [
        { icon: 'info', text: t('To find a vehicle, type its number in the map’s search. Its line opens, with the vehicle on the map.') },
      ],
    },
    {
      id: 'ac',
      title: t('Report the AC'),
      shot: 'ac',
      steps: [
        t('Open the AC tab at the bottom.'),
        t('Reports go out under your device’s name, asked for when you first open the app. A device can report the same vehicle twice a day, and send 20 reports a day in all.'),
        t('Type the vehicle’s number: it is on the vehicle, and on its card in the arrivals.'),
        t('Tap whether the AC works or is broken. Everyone sees it on that vehicle.'),
        t('Tap a counter below the form to see its reports: one counts the reports sent from your device, the other every report on this server.'),
      ],
      tips: [
        { icon: 'info', text: t('On cold days, when the day’s typical temperature in Bucharest is below 18 °C, the AC tab becomes the Heating tab and the snowflake becomes heat waves. Heating reports work the same way.') },
      ],
    },
    {
      id: 'times',
      title: t('A time for every vehicle'),
      shot: 'times',
      steps: [
        t('STB gives live times for about three vehicles per line. OpenTB times the others from where they are, marked “estimated”.'),
        t('When you open a stop, its timetable shows at once; the live times replace it a few seconds later.'),
      ],
      tips: [
        { icon: 'info', text: t('Estimated times follow STB’s own running times. Like STB’s, they do not know about traffic.') },
        { icon: 'info', text: t('Late in the evening the arrivals reach past midnight: you see the first trips of the morning, from the right day’s timetable.') },
      ],
    },
    {
      id: 'badges',
      title: t('One mode at a stop'),
      shot: 'badges',
      steps: [
        t('A stop served by several modes, or several metro lines, sends out a badge for each once there is room on the map.'),
        t('Tap a badge to see only that mode’s, or that metro line’s, arrivals.'),
        t('Tap the × on the chip in the arrivals to see everything again.'),
      ],
    },
    {
      id: 'metro',
      title: t('The metro on the same map'),
      shot: 'metro',
      steps: [
        t('Metro stations wear the colours of their lines, one band for each line that stops there.'),
        t('Tap a station for its next trains, the same way as any stop.'),
        t('The Metro filter at the bottom of the map shows only the metro.'),
      ],
    },
    {
      id: 'weather',
      title: t('Weather at a glance'),
      shot: 'weather',
      steps: [
        t('The next hours of weather sit at the top right of the map.'),
        t('Tap them to open your phone’s weather app.'),
      ],
      tips: [
        { icon: 'info', text: t('Settings, Map: choose up to 12 hours, or 0 to hide it. When they do not all fit, slide them sideways.') },
      ],
    },
    {
      id: 'warnings',
      title: t('Warnings that clear themselves'),
      shot: 'warnings',
      steps: [
        t('A line with a problem (blocked, diverted) shows an orange warning in the arrivals, for as long as it lasts.'),
        t('When STB says it runs normally again, the warning turns green and says since when.'),
        t('A while later it goes away by itself. A new problem on the line replaces it straight away.'),
      ],
      tips: [
        { icon: 'info', text: t('Settings, Arrivals, Line warnings: choose how many hours (0 to 24) they stay.') },
      ],
    },
    {
      id: 'tickets',
      title: t('Paying on board, step by step'),
      shot: 'tickets',
      steps: [
        t('Tap the ticket button on the map.'),
        t('Open “Buy your ticket on board”.'),
        t('Pick the machine you see in the vehicle, yellow or orange, and follow the pictures.'),
      ],
      tips: [
        { icon: 'info', text: t('Bought a ticket by SMS? The ticket button counts down how long it is still valid. In the Android app, OpenTB can send the SMS for you.') },
      ],
    },
    {
      id: 'favourites',
      title: t('Favourite stops'),
      shot: 'favourites',
      steps: [
        t('Open a stop and tap its star to save it.'),
        t('The star at the top of the map lists your stops. Tap one to open it.'),
      ],
      tips: [
        { icon: 'info', text: t('Your favourite stops show on the map as gold stars, even zoomed out.') },
      ],
    },
    {
      id: 'several',
      title: t('Several stops at once'),
      shot: 'several',
      steps: [
        t('Open a stop, then tap “Other stops here”: the rest of its station opens too, nearest first.'),
        t('Or tap “Add stop”, then any other stop on the map.'),
        t('Up to 4 stops show one under the other, each with its own arrivals. The map shows the vehicles coming to each of them, and zooms in or out to fit them all.'),
        t('Tap the star to save them together. The star at the top of the map opens them all again.'),
      ],
      tips: [
        { icon: 'info', text: t('Handy when changing lines: see the stop you get off at and the one you change to.') },
        { icon: 'info', text: t('The × beside a stop’s name closes only that stop.') },
      ],
    },
    {
      id: 'room',
      title: t('More map, less panel'),
      shot: 'room',
      steps: [
        t('On a phone, swipe the arrivals down to fold them to their header. Swipe up, or tap the handle, to bring them back.'),
        t('On a phone, drag the arrivals all the way up to fill the screen.'),
        t('On a computer, drag the panel to the right, or use the arrow beside its star. Click the strip to bring it back.'),
        t('While vehicles are shown, the top bar steps aside on phones so the map has more room.'),
      ],
    },
  ];
}

function Shot({ name, alt }: { name: string; alt: string }) {
  const lang = useLang();
  return (
    <figure className="flex justify-center">
      <img
        src={`/tour/${lang}/${name}.webp`}
        alt={alt}
        loading="lazy"
        className="block max-w-full max-h-[85vh] w-auto h-auto rounded-[var(--radius-lg)] border border-[color:var(--color-line)] shadow-[var(--shadow-pop)]"
      />
    </figure>
  );
}

function jump(id: string) {
  const smooth = !window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  document.getElementById(`guide-${id}`)?.scrollIntoView({ block: 'start', behavior: smooth ? 'smooth' : 'auto' });
}

export function GuidePage() {
  const t = useT();
  const list = sections(t);
  return (
    <div className="opentb-scroll h-full overflow-y-auto pb-8">
      <PageHeader
        title={t('Beyond InfoTB')}
        subtitle={t('What only OpenTB does, and how to use it')}
        trailing={(
          <Link to="/settings" className="text-[14px] font-semibold text-[color:var(--color-primary)] hover:underline">
            {t('Settings')}
          </Link>
        )}
      />
      <div className="max-w-[560px] desktop:max-w-[720px] mx-auto px-4 pt-4 space-y-4">
        <p className="text-[14px] text-[color:var(--color-text-2)] leading-relaxed">
          {t('InfoTB plans your trips and shows each line’s vehicles. OpenTB adds what follows. Tap one to go straight to it.')}
        </p>
        <nav aria-label={t('Beyond InfoTB')} className="grid grid-cols-2 gap-2">
          {list.map((s) => (
            <button
              key={s.id}
              type="button"
              onClick={() => jump(s.id)}
              className="card px-3 py-2.5 text-left flex items-center gap-2 hover:bg-[color:var(--color-surface-2)] active:bg-[color:var(--color-surface-2)]"
            >
              <span className="min-w-0 flex-1 text-[13px] font-semibold leading-tight text-[color:var(--color-text-1)]">{s.title}</span>
              <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"
                strokeLinecap="round" strokeLinejoin="round" aria-hidden className="shrink-0 text-[color:var(--color-primary)]">
                <path d="M6 9l6 6 6-6" />
              </svg>
            </button>
          ))}
        </nav>

        {list.map((s) => (
          <section key={s.id} id={`guide-${s.id}`} className="scroll-mt-24 space-y-3 pt-4">
            <h2 className="text-[18px] font-bold tracking-tight text-[color:var(--color-text-1)]">{s.title}</h2>
            <Shot name={s.shot} alt={s.title} />
            <ol className="space-y-2">
              {s.steps.map((text, i) => <Step key={i} n={i + 1}>{text}</Step>)}
            </ol>
            {s.tips && (
              <Tips label={t('Good to know')}>
                {s.tips.map((tip, i) => <Tip key={i} icon={tip.icon}>{tip.text}</Tip>)}
              </Tips>
            )}
          </section>
        ))}

        <p className="pt-4 text-[12px] text-[color:var(--color-text-3)] leading-relaxed">
          {t('Screenshots from OpenTB itself; live data changes all the time, so yours will look a little different.')}
        </p>
      </div>
    </div>
  );
}
