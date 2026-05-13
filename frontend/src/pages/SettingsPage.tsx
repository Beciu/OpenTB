import { useSettings } from '../store';
import type { StopArrivalsSource } from '../types';
import { PageHeader } from '../components/PageHeader';

type HorizonOpt = '1800' | '3600' | '7200' | '14400' | '28800';

export function SettingsPage() {
  const {
    arrivalsSource, setArrivalsSource,
    vehiclesPerLine, setVehiclesPerLine,
    mapVehiclesPerLine, setMapVehiclesPerLine,
    arrivalsHorizonSec, setArrivalsHorizonSec,
    debugMode, setDebugMode,
  } = useSettings();

  return (
    <div className="natb-scroll h-full overflow-y-auto pb-6">
      <PageHeader title="Settings" subtitle="Saved on this device" />

      <div className="max-w-2xl mx-auto px-4 pt-4 space-y-5">
        <Group label="Arrivals">
          <Row
            title="Data source"
            description="Live = real GPS only. Schedule = timetable only. Both = the richest view."
          >
            <Segmented<StopArrivalsSource>
              value={arrivalsSource}
              onChange={setArrivalsSource}
              options={[
                { value: 'both', label: 'Both' },
                { value: 'live', label: 'Live' },
                { value: 'schedule', label: 'Schedule' },
              ]}
            />
          </Row>
          <Row
            title="Vehicles per line"
            description="How many upcoming arrivals to show under each line at a stop. Live entries fill first."
          >
            <Stepper value={vehiclesPerLine} min={1} max={12} onChange={setVehiclesPerLine} />
          </Row>
          <Row
            title="Map vehicles per line"
            description="When a stop is selected, how many live vehicles per line to plot on the map. 0 disables the overlay entirely. Capped by the panel setting above."
          >
            <Stepper
              value={mapVehiclesPerLine}
              min={0}
              max={vehiclesPerLine}
              onChange={setMapVehiclesPerLine}
            />
          </Row>
          <Row
            title="Look-ahead window"
            description="How far into the future scheduled arrivals can surface. Night lines may not appear until they enter this window."
          >
            <Segmented<HorizonOpt>
              value={String(arrivalsHorizonSec) as HorizonOpt}
              onChange={(v) => setArrivalsHorizonSec(parseInt(v, 10))}
              options={[
                { value: '1800',  label: '30m' },
                { value: '3600',  label: '1h' },
                { value: '7200',  label: '2h' },
                { value: '14400', label: '4h' },
                { value: '28800', label: '8h' },
              ]}
            />
          </Row>
        </Group>

        <Group label="Debug">
          <Row
            title="Show data source overlay"
            description="Floating badge in the corner of the map showing whether the polyline, stops, and vehicles came from info.stb or from a GTFS fallback."
          >
            <Toggle value={debugMode} onChange={setDebugMode} />
          </Row>
        </Group>

        <Group label="About">
          <Row title="Version">
            <span className="text-[13px] text-[color:var(--color-text-2)]">0.2.0</span>
          </Row>
          <Row title="Map data">
            <a
              href="https://www.openstreetmap.org/copyright"
              target="_blank"
              rel="noreferrer"
              className="text-[13px] text-[color:var(--color-primary)] hover:underline"
            >
              © OpenStreetMap
            </a>
          </Row>
          <Row title="Lineage">
            <span className="text-[13px] text-[color:var(--color-text-2)]">Inspired by NexTB</span>
          </Row>
        </Group>
      </div>
    </div>
  );
}

function Group({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <section>
      <h2 className="px-1 mb-2 text-[12px] font-semibold text-[color:var(--color-text-3)]">
        {label}
      </h2>
      <div className="card divide-y divide-[color:var(--color-line-soft)]">
        {children}
      </div>
    </section>
  );
}

function Row({
  title, description, children,
}: {
  title: string; description?: string; children: React.ReactNode;
}) {
  return (
    <div className="flex items-center justify-between gap-4 px-4 py-3 desktop:py-2">
      <div className="min-w-0">
        <p className="text-[14px] desktop:text-[13px] text-[color:var(--color-text-1)]">{title}</p>
        {description && (
          <p className="mt-0.5 text-[12px] desktop:text-[11px] text-[color:var(--color-text-3)]">{description}</p>
        )}
      </div>
      <div className="shrink-0">{children}</div>
    </div>
  );
}

function Stepper({
  value, min, max, onChange,
}: {
  value: number; min: number; max: number; onChange: (n: number) => void;
}) {
  return (
    <div className="
      flex items-center gap-1
      bg-[color:var(--color-canvas-2)]
      border border-[color:var(--color-line)]
      rounded-full p-0.5
    ">
      <button
        onClick={() => onChange(value - 1)}
        disabled={value <= min}
        className="
          w-8 h-8 rounded-full
          text-[color:var(--color-text-2)] hover:text-[color:var(--color-text-1)]
          disabled:opacity-40 disabled:cursor-not-allowed
          flex items-center justify-center text-lg font-bold
        "
        aria-label="Decrease"
      >
        −
      </button>
      <span className="min-w-[28px] text-center text-[14px] font-bold tabular-nums text-[color:var(--color-text-1)]">
        {value}
      </span>
      <button
        onClick={() => onChange(value + 1)}
        disabled={value >= max}
        className="
          w-8 h-8 rounded-full
          text-[color:var(--color-text-2)] hover:text-[color:var(--color-text-1)]
          disabled:opacity-40 disabled:cursor-not-allowed
          flex items-center justify-center text-lg font-bold
        "
        aria-label="Increase"
      >
        +
      </button>
    </div>
  );
}

function Toggle({
  value, onChange,
}: {
  value: boolean; onChange: (v: boolean) => void;
}) {
  return (
    <button
      onClick={() => onChange(!value)}
      role="switch"
      aria-checked={value}
      className={`
        relative inline-flex items-center
        w-11 h-6 rounded-full
        transition-colors
        ${value
          ? 'bg-[color:var(--color-primary)]'
          : 'bg-[color:var(--color-canvas-2)] border border-[color:var(--color-line)]'}
      `}
    >
      <span
        className={`
          absolute top-0.5
          w-5 h-5 rounded-full bg-white shadow
          transition-transform
          ${value ? 'translate-x-[22px]' : 'translate-x-0.5'}
        `}
      />
    </button>
  );
}

function Segmented<T extends string>({
  value, onChange, options,
}: {
  value: T;
  onChange: (v: T) => void;
  options: Array<{ value: T; label: string }>;
}) {
  return (
    <div className="flex bg-[color:var(--color-canvas-2)] border border-[color:var(--color-line)] rounded-full p-0.5">
      {options.map((o) => (
        <button
          key={o.value}
          onClick={() => onChange(o.value)}
          className={`
            px-3 py-1 rounded-full text-[12px] font-semibold
            transition-colors
            ${value === o.value
              ? 'bg-[color:var(--color-primary)] text-[color:var(--color-primary-ink)]'
              : 'text-[color:var(--color-text-2)] hover:text-[color:var(--color-text-1)]'}
          `}
        >
          {o.label}
        </button>
      ))}
    </div>
  );
}
