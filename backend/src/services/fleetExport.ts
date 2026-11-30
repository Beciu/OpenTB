// Weekly workbook of the whole STB fleet, and the other companies' buses
// seen live (STV, STCM, Regio Serv), for publishing alongside the AC
// report CSVs (scripts/publish-ac-reports.sh). In Romanian, the language
// of its readers, and all in plain ASCII (no diacritics) so any program
// or database reads it the same way:
//
//   local-data/exports/fleet/2026-W41.xlsx   Vehicule · Modele · Rapoarte AC · Despre
//   local-data/exports/fleet/2026-W41.csv    the Vehicule sheet, for databases
//
// One row per vehicle: the fleet list (data/vehicles.csv, from
// tramvaie.csv), the model batches (data/ranges.csv; the Yutong
// trolleybuses 5601–5622 are listed one by one), which models have AC
// (data/modele.csv), what the live APIs showed that week (fleet register:
// lines, plate, passenger counts; services/fleetRegistry) and the week's
// AC reports and verdict. Like the AC report CSVs, a week's files are
// written once the week is over, in exclusive mode, and never replaced.

import fs from 'node:fs';
import path from 'node:path';
import ExcelJS from 'exceljs';
import cron from 'node-cron';
import { sql } from 'drizzle-orm';
import { config } from '../config.js';
import { db } from '../db/client.js';
import { log } from '../log.js';
import { writeOnce } from './writeOnce.js';
import { serverId, tally } from './acVotes.js';
import { flushFleetRegistry, normalPlate, PLATE_KEY } from './fleetRegistry.js';
import { ascii, asciiValue } from './ascii.js';

// Batches listed vehicle by vehicle (every number in the range exists).
const LISTED_BATCHES = [{ min: 5601, max: 5622 }];
const WEEK_OF = (col: string) => `to_char(${col} AT TIME ZONE 'Europe/Bucharest', 'IYYY-"W"IW')`;

export const fleetExportDir = () => path.join(config.localDataDir, 'exports', 'fleet');

type Row = Record<string, string | number | boolean | Date | null>;

const COLUMNS: Array<{ key: string; width: number; about: string }> = [
  { key: 'nr_parc', width: 9, about: 'Numărul de parc, cel scris pe vehicul. Gol la autobuzele altor operatori pentru care niciun API nu dă numărul de parc: acolo vehiculul e dat de numărul de înmatriculare.' },
  { key: 'tip_vehicul', width: 11, about: 'tramvai, troleibuz sau autobuz (din lista parcului, altfel din seria de modele).' },
  { key: 'operator', width: 20, about: 'STB când numărul e în lista parcului sau într-o serie STB cunoscută. Altfel, operatorul liniilor pe care a circulat (STV, STCM, Regio Serv Transport sau STB); necunoscut când nu a fost văzut pe nicio linie.' },
  { key: 'model', width: 24, about: 'Modelul (din lista parcului, altfel din seria din ranges.csv).' },
  { key: 'submodel', width: 22, about: 'Submodel / variantă (lista parcului).' },
  { key: 'model_initial', width: 18, about: 'Modelul dinainte de o modernizare (lista parcului).' },
  { key: 'an_fabricatie', width: 12, about: 'Anul fabricației (lista parcului).' },
  { key: 'depou', width: 14, about: 'Depoul (lista parcului).' },
  { key: 'inmatriculare_lista', width: 18, about: 'Înmatricularea trecută în lista parcului.' },
  { key: 'numar_inmatriculare', width: 18, about: 'Numărul de înmatriculare raportat de mo-bi (cel mai recent).' },
  { key: 'model_are_ac', width: 13, about: 'da / nu din modele.csv; necunoscut când modelul nu apare acolo.' },
  { key: 'in_lista_parc', width: 13, about: 'da când numărul e în vehicles.csv (tramvaie.csv) sau într-o serie listată vehicul cu vehicul.' },
  { key: 'vazut_saptamana_aceasta', width: 22, about: 'da când info.stb sau mo-bi l-au arătat circulând în această săptămână.' },
  { key: 'linii_saptamana_aceasta', width: 22, about: 'Liniile pe care a circulat în această săptămână, văzute live.' },
  { key: 'prima_vedere_saptamana', width: 21, about: 'Prima apariție live în această săptămână.' },
  { key: 'ultima_vedere_saptamana', width: 21, about: 'Ultima apariție live în această săptămână.' },
  { key: 'prima_vedere_vreodata', width: 21, about: 'Prima apariție live de când OpenTB ține registrul.' },
  { key: 'vazut_de', width: 16, about: 'Ce API live l-a arătat: info.stb, mo-bi sau ambele.' },
  { key: 'numarare_pasageri', width: 17, about: 'da când mo-bi a raportat un număr de pasageri pentru el.' },
  { key: 'rapoarte_ac_defect', width: 17, about: 'Rapoarte „AC defect” trimise pe acest server în această săptămână.' },
  { key: 'rapoarte_ac_functional', width: 20, about: 'Rapoarte „AC funcțional” trimise pe acest server în această săptămână.' },
  { key: 'verdict_ac_final_saptamana', width: 24, about: 'Verdictul călătorilor acestui server la sfârșitul săptămânii: defect, funcțional sau niciunul (fără majoritate clară).' },
  { key: 'eticheta_ac_la_export', width: 22, about: 'Eticheta AC afișată de aplicație când a fost făcut fișierul (cu voturile celorlalte servere): raportat_defect, raportat_functional, are_ac, fara_ac sau necunoscut.' },
  { key: 'istoric', width: 40, about: 'Modernizări, revopsiri, transferuri (lista parcului).' },
  { key: 'observatii', width: 40, about: 'Observații (lista parcului).' },
];

const MODE_RO: Record<string, string> = { tram: 'tramvai', trolleybus: 'troleibuz', bus: 'autobuz' };
// routes.operator (from the GTFS agencies) -> the name in the files.
const OPERATOR_NAME: Record<string, string> = { stbsa: 'STB', stvsa: 'STV', stcm: 'STCM', regioserv: 'Regio Serv Transport' };

async function weekBounds(week: string): Promise<{ start: Date; end: Date }> {
  const [y, w] = week.split('-W');
  const r = await db.execute<{ start: Date; end: Date }>(sql`
    SELECT (to_date(${`${y}-${w}`}, 'IYYY-IW')::timestamp AT TIME ZONE 'Europe/Bucharest') AS start,
           ((to_date(${`${y}-${w}`}, 'IYYY-IW') + 7)::timestamp AT TIME ZONE 'Europe/Bucharest') AS "end"`);
  return { start: new Date(r.rows[0]!.start), end: new Date(r.rows[0]!.end) };
}

const yn = (b: boolean | null | undefined) => (b == null ? 'necunoscut' : b ? 'da' : 'nu');

// The workbook (and its Vehicles CSV) for one week, as of `asOf`
// (the week's end for a finished week; now for a preview).
export async function buildFleetWorkbook(week: string, asOf?: Date): Promise<{ xlsx: Buffer; csv: string; vehicles: number }> {
  const { start, end } = await weekBounds(week);
  const cut = asOf && asOf < end ? asOf : end;
  const origin = await serverId();
  const [models, ranges, attrs, seen, weekRows, acNow] = await Promise.all([
    db.execute<Record<string, unknown>>(sql`SELECT * FROM vehicle_models`),
    db.execute<{ min_fleet: number; max_fleet: number; model: string; transport_type: string }>(sql`SELECT min_fleet, max_fleet, model, transport_type FROM vehicle_ranges ORDER BY min_fleet`),
    db.execute<{ model: string; has_ac: boolean }>(sql`SELECT model, has_ac FROM model_attributes`),
    db.execute<Record<string, unknown>>(sql`SELECT * FROM fleet_seen WHERE first_seen <= ${cut}`),
    db.execute<Record<string, unknown>>(sql`SELECT * FROM fleet_week WHERE week = ${week}`),
    db.execute<{ vehicle_id: string; status: string }>(sql`SELECT vehicle_id, status FROM ac_reports WHERE kind = 'ac'`),
  ]);
  const lineOps = await db.execute<{ name: string; operator: string | null }>(sql`SELECT route_short_name AS name, operator FROM routes`);
  const opsOfLine = new Map<string, Set<string>>();
  for (const r of lineOps.rows) {
    if (!r.operator) continue;
    const set = opsOfLine.get(r.name) ?? new Set<string>();
    set.add(r.operator);
    opsOfLine.set(r.name, set);
  }
  // The company running the lines a vehicle was seen on: another company
  // wins over STB (lines shared by name, or mo-bi naming the wrong line).
  const operatorOf = (lines: string[]): string => {
    const count = new Map<string, number>();
    for (const l of lines) for (const o of opsOfLine.get(l) ?? []) count.set(o, (count.get(o) ?? 0) + 1);
    const other = [...count.entries()].filter(([o]) => o !== 'stbsa').sort((a, b) => b[1] - a[1])[0];
    if (other) return OPERATOR_NAME[other[0]] ?? other[0];
    return count.has('stbsa') ? 'STB' : 'necunoscut';
  };
  const reports = await db.execute<{ id: string; vehicle_id: string; status: string; reported_at: Date; reporter: string | null }>(sql`
    SELECT id, vehicle_id, status, reported_at, reporter FROM ac_report_events
    WHERE origin = ${origin} AND kind = 'ac' AND reported_at < ${cut} AND reported_at >= ${new Date(cut.getTime() - 14 * 86_400_000)}`);

  const vm = new Map(models.rows.map((r) => [String(r.fleet_no), r]));
  const hasAc = new Map(attrs.rows.map((r) => [r.model, r.has_ac]));
  const fs_ = new Map(seen.rows.map((r) => [String(r.fleet), r]));
  const fw = new Map(weekRows.rows.map((r) => [String(r.fleet), r]));
  const badge = new Map(acNow.rows.map((r) => [r.vehicle_id, r.status]));
  const votesByVehicle = new Map<string, Array<{ status: string; reportedAt: Date; reporter: string | null; id: string }>>();
  for (const r of reports.rows) {
    const list = votesByVehicle.get(r.vehicle_id) ?? [];
    list.push({ status: r.status, reportedAt: new Date(r.reported_at), reporter: r.reporter, id: r.id });
    votesByVehicle.set(r.vehicle_id, list);
  }
  const rangeOf = (n: number) => ranges.rows.find((r) => n >= r.min_fleet && n <= r.max_fleet);

  // A bus first kept under its plate and later linked to its fleet number
  // is one vehicle: its plate rows fold into the numbered one.
  const fleetByPlate = new Map<string, string>();
  for (const [k, r] of fs_) if (!k.startsWith(PLATE_KEY) && r.plate) fleetByPlate.set(normalPlate(String(r.plate)), k);
  for (const k of new Set([...fs_.keys(), ...fw.keys()])) {
    if (!k.startsWith(PLATE_KEY)) continue;
    const to = fleetByPlate.get(k.slice(PLATE_KEY.length));
    if (!to) continue;
    const pw = fw.get(k), tw = fw.get(to);
    if (pw) {
      fw.set(to, tw ? {
        ...tw,
        lines: [...new Set([...(tw.lines as string[]), ...(pw.lines as string[])])].sort(),
        first_at: new Date(Math.min(+new Date(tw.first_at as string), +new Date(pw.first_at as string))).toISOString(),
        last_at: new Date(Math.max(+new Date(tw.last_at as string), +new Date(pw.last_at as string))).toISOString(),
      } : pw);
    }
    const ps = fs_.get(k), ts = fs_.get(to);
    if (ps && ts && +new Date(ps.first_seen as string) < +new Date(ts.first_seen as string)) fs_.set(to, { ...ts, first_seen: ps.first_seen });
    fs_.delete(k); fw.delete(k);
  }

  const numbers = new Set<string>([...vm.keys(), ...fs_.keys(), ...fw.keys()]);
  for (const b of LISTED_BATCHES) for (let n = b.min; n <= b.max; n++) numbers.add(String(n));

  const rows: Row[] = [];
  for (const fleet of numbers) {
    const byPlate = fleet.startsWith(PLATE_KEY);
    const n = byPlate ? NaN : Number(fleet);
    const m = byPlate ? undefined : vm.get(fleet);
    const rg = byPlate ? undefined : rangeOf(n);
    const model = (m?.model as string | undefined) ?? rg?.model ?? null;
    const s = fs_.get(fleet);
    const w = fw.get(fleet);
    const listed = !!m || LISTED_BATCHES.some((b) => n >= b.min && n <= b.max);
    const linesSeen = w ? (w.lines as string[]) : s?.last_line ? [String(s.last_line)] : [];
    const weekVotes = (votesByVehicle.get(fleet) ?? []).filter((v) => v.reportedAt >= start);
    const verdict = tally(votesByVehicle.get(fleet) ?? [], cut.getTime());
    const modelAc = model != null && hasAc.has(model) ? hasAc.get(model)! : null;
    const b = badge.get(fleet);
    // Other companies run buses only.
    const operator = m || rg || listed ? 'STB' : operatorOf(linesSeen);
    const mode = (m?.transport_type as string | undefined) ?? rg?.transport_type
      ?? (byPlate || (operator !== 'STB' && operator !== 'necunoscut') ? 'bus' : null);
    rows.push({
      nr_parc: byPlate ? null : n,
      tip_vehicul: mode ? MODE_RO[mode] ?? mode : null,
      operator,
      model,
      submodel: (m?.sub_model as string | null) ?? null,
      model_initial: (m?.original_model as string | null) ?? null,
      an_fabricatie: (m?.year_built as number | null) ?? null,
      depou: (m?.depot as string | null) ?? null,
      inmatriculare_lista: (m?.registration as string | null) ?? null,
      numar_inmatriculare: (s?.plate as string | null) ?? (byPlate ? fleet.slice(PLATE_KEY.length) : null),
      model_are_ac: model == null ? 'necunoscut' : yn(modelAc),
      in_lista_parc: listed ? 'da' : 'nu',
      vazut_saptamana_aceasta: w ? 'da' : 'nu',
      linii_saptamana_aceasta: w ? (w.lines as string[]).join(' ') : null,
      prima_vedere_saptamana: w ? new Date(w.first_at as string) : null,
      ultima_vedere_saptamana: w ? new Date(w.last_at as string) : null,
      prima_vedere_vreodata: s ? new Date(s.first_seen as string) : null,
      vazut_de: s ? [s.seen_info_stb && 'info.stb', s.seen_mobi && 'mo-bi'].filter(Boolean).join(' + ') || null : null,
      numarare_pasageri: s ? yn(s.passenger_counts as boolean) : null,
      rapoarte_ac_defect: weekVotes.filter((v) => v.status === 'broken').length,
      rapoarte_ac_functional: weekVotes.filter((v) => v.status === 'functional').length,
      verdict_ac_final_saptamana: verdict ? (verdict.status === 'broken' ? 'defect' : 'functional') : 'niciunul',
      eticheta_ac_la_export: b ? (b === 'broken' ? 'raportat_defect' : 'raportat_functional')
        : modelAc == null ? 'necunoscut' : modelAc ? 'are_ac' : 'fara_ac',
      istoric: (m?.history as string | null) ?? null,
      observatii: (m?.notes as string | null) ?? null,
    });
  }
  const modeOrder: Record<string, number> = { tramvai: 0, troleibuz: 1, autobuz: 2 };
  // STB first, then each other company; by fleet number, plate-only rows last.
  const opOrder = (r: Row) => (r.operator === 'STB' ? 0 : r.operator === 'necunoscut' ? 2 : 1);
  rows.sort((a, b) => (modeOrder[String(a.tip_vehicul)] ?? 3) - (modeOrder[String(b.tip_vehicul)] ?? 3)
    || opOrder(a) - opOrder(b) || String(a.operator).localeCompare(String(b.operator))
    || (a.nr_parc == null ? 1 : 0) - (b.nr_parc == null ? 1 : 0)
    || Number(a.nr_parc ?? 0) - Number(b.nr_parc ?? 0)
    || String(a.numar_inmatriculare ?? '').localeCompare(String(b.numar_inmatriculare ?? '')));
  for (const r of rows) for (const k of Object.keys(r)) r[k] = asciiValue(r[k]);

  const wb = new ExcelJS.Workbook();
  wb.creator = 'OpenTB';
  wb.created = new Date();
  const header = (ws: ExcelJS.Worksheet) => {
    ws.getRow(1).font = { bold: true, color: { argb: 'FFFFFFFF' } };
    ws.getRow(1).fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF33AA44' } };
    ws.views = [{ state: 'frozen', ySplit: 1 }];
  };

  const vs = wb.addWorksheet('Vehicule');
  vs.columns = COLUMNS.map((c) => ({ header: c.key, key: c.key, width: c.width }));
  vs.addRows(rows);
  for (const k of ['prima_vedere_saptamana', 'ultima_vedere_saptamana', 'prima_vedere_vreodata']) vs.getColumn(k).numFmt = 'yyyy-mm-dd hh:mm';
  vs.autoFilter = { from: { row: 1, column: 1 }, to: { row: 1, column: COLUMNS.length } };
  header(vs);

  const ms = wb.addWorksheet('Modele');
  ms.columns = [
    { header: 'model', key: 'model', width: 26 }, { header: 'tip_vehicul', key: 'mode', width: 11 },
    { header: 'are_ac', key: 'has_ac', width: 11 }, { header: 'numere_parc', key: 'range', width: 22 },
    { header: 'vehicule_in_fisier', key: 'count', width: 17 }, { header: 'vazute_saptamana_aceasta', key: 'seen', width: 23 },
  ];
  const byModel = new Map<string, { mode: string | null; count: number; seen: number; ranges: string[] }>();
  for (const r of rows) {
    const k = String(r.model ?? '(necunoscut)');
    const e = byModel.get(k) ?? { mode: r.tip_vehicul as string | null, count: 0, seen: 0, ranges: [] };
    e.count++; if (r.vazut_saptamana_aceasta === 'da') e.seen++;
    byModel.set(k, e);
  }
  for (const rg of ranges.rows) byModel.get(rg.model)?.ranges.push(`${rg.min_fleet}–${rg.max_fleet}`);
  ms.addRows([...byModel.entries()].sort((a, b) => a[0].localeCompare(b[0])).map(([model, e]) => ({
    model: ascii(model), mode: e.mode, has_ac: model === '(necunoscut)' ? 'necunoscut' : yn(hasAc.has(model) ? hasAc.get(model)! : null), range: ascii(e.ranges.join(', ')) || null, count: e.count, seen: e.seen,
  })));
  header(ms);

  const rs = wb.addWorksheet('Rapoarte AC');
  rs.columns = [
    { header: 'id_raport', key: 'id', width: 38 }, { header: 'data_raport', key: 'at', width: 19 },
    { header: 'vehicul', key: 'v', width: 9 }, { header: 'stare', key: 's', width: 12 },
  ];
  rs.addRows(reports.rows.filter((r) => new Date(r.reported_at) >= start)
    .sort((a, b) => +new Date(a.reported_at) - +new Date(b.reported_at))
    .map((r) => ({ id: r.id, at: new Date(r.reported_at), v: Number(r.vehicle_id), s: r.status === 'broken' ? 'defect' : 'functional' })));
  rs.getColumn('at').numFmt = 'yyyy-mm-dd hh:mm';
  header(rs);

  const as = wb.addWorksheet('Despre');
  as.columns = [{ header: 'coloana', key: 'c', width: 26 }, { header: 'semnificatie', key: 'm', width: 110 }];
  as.addRows([
    { c: 'săptămâna', m: `${week} (luni–duminică, ora României)${asOf && asOf < end ? `, provizoriu, până la ${asOf.toISOString()}` : ''}` },
    { c: 'sursa', m: 'OpenTB — lista parcului (tramvaie.csv), seriile de modele, aparițiile live din info.stb și mo-bi, rapoartele AC trimise pe acest server.' },
    { c: 'id_raport (foaia Rapoarte AC)', m: 'Codul unic al fiecărui raport, dat de server când îl salvează. Același cod apare în fișierele săptămânale și în jurnalul local pe dispozitive, așa că un raport poate fi regăsit oriunde fără să se știe cine l-a trimis.' },
    { c: '', m: '' },
    ...COLUMNS.map((c) => ({ c: c.key, m: c.about })),
  ].map((r) => ({ c: ascii(r.c), m: ascii(r.m) })));
  header(as);

  const xlsx = Buffer.from(await wb.xlsx.writeBuffer());
  const esc = (v: unknown) => {
    if (v == null) return '';
    // Spreadsheet formula guard: a text cell starting with = + - @ opens as text.
    let s = v instanceof Date ? v.toISOString() : String(v);
    if (/^[=+\-@\t\r]/.test(s) && !/^-?\d+(\.\d+)?$/.test(s)) s = `'${s}`;
    return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  };
  const csv = [COLUMNS.map((c) => c.key).join(','), ...rows.map((r) => COLUMNS.map((c) => esc(r[c.key])).join(','))].join('\n') + '\n';
  return { xlsx, csv, vehicles: rows.length };
}

// Writes the workbook and CSV of every finished week since the fleet
// register started that doesn't have them yet; never replaces a file.
export async function exportFinishedFleetWeeks(): Promise<string[]> {
  const dir = fleetExportDir();
  await fs.promises.mkdir(dir, { recursive: true });
  await flushFleetRegistry();
  const weeks = await db.execute<{ week: string }>(sql`
    SELECT DISTINCT week FROM fleet_week
    WHERE week < to_char(now() AT TIME ZONE 'Europe/Bucharest', 'IYYY-"W"IW') ORDER BY week`);
  const written: string[] = [];
  for (const { week } of weeks.rows) {
    const xlsxFile = path.join(dir, `${week}.xlsx`), csvFile = path.join(dir, `${week}.csv`);
    if (fs.existsSync(xlsxFile) && fs.existsSync(csvFile)) continue;
    const { xlsx, csv } = await buildFleetWorkbook(week);
    for (const [file, data] of [[xlsxFile, xlsx], [csvFile, csv]] as const) {
      try { await writeOnce(file, data); }
      catch (err) { if ((err as NodeJS.ErrnoException).code !== 'EEXIST') throw err; }
    }
    written.push(week);
  }
  if (written.length) log.info('fleet workbooks exported', { weeks: written, dir });
  return written;
}

// Once (0.4.4): the files written before had diacritics and no operator
// names for other companies' buses. Each finished week's files are
// rebuilt in today's form, and the AC report CSVs made plain ASCII; the
// originals are kept in <folder>/inainte-de-0.4.4/. A mark file stops it
// from ever running again.
const REBUILT_MARK = '.refacut-0.4.4';
const KEEP_DIR = 'inainte-de-0.4.4';

async function keepOriginal(dir: string, file: string): Promise<void> {
  const keep = path.join(dir, KEEP_DIR);
  await fs.promises.mkdir(keep, { recursive: true });
  try { await fs.promises.copyFile(path.join(dir, file), path.join(keep, file), fs.constants.COPYFILE_EXCL); }
  catch (err) { if ((err as NodeJS.ErrnoException).code !== 'EEXIST') throw err; }
}

async function replaceFile(file: string, data: string | Buffer): Promise<void> {
  const tmp = `${file}.tmp`;
  await fs.promises.writeFile(tmp, data);
  await fs.promises.rename(tmp, file);
}

export async function rebuildOldExportsOnce(): Promise<void> {
  const root = path.join(config.localDataDir, 'exports');
  if (!fs.existsSync(root) || fs.existsSync(path.join(root, REBUILT_MARK))) return;
  const done: string[] = [];
  const fleetDir = fleetExportDir();
  if (fs.existsSync(fleetDir)) {
    await flushFleetRegistry();
    const files = (await fs.promises.readdir(fleetDir)).filter((f) => /^\d{4}-W\d{2}\.(csv|xlsx)$/.test(f));
    for (const week of [...new Set(files.map((f) => f.slice(0, 8)))].sort()) {
      const { xlsx, csv } = await buildFleetWorkbook(week);
      for (const [name, data] of [[`${week}.xlsx`, xlsx], [`${week}.csv`, csv]] as const) {
        if (!files.includes(name)) continue;
        await keepOriginal(fleetDir, name);
        await replaceFile(path.join(fleetDir, name), data);
        done.push(`fleet/${name}`);
      }
    }
  }
  const acDir = path.join(root, 'ac-reports');
  if (fs.existsSync(acDir)) {
    for (const name of (await fs.promises.readdir(acDir)).filter((f) => /^\d{4}-W\d{2}\.csv$/.test(f))) {
      const text = await fs.promises.readFile(path.join(acDir, name), 'utf8');
      const plain = ascii(text);
      if (plain === text) continue;
      await keepOriginal(acDir, name);
      await replaceFile(path.join(acDir, name), plain);
      done.push(`ac-reports/${name}`);
    }
  }
  await fs.promises.writeFile(path.join(root, REBUILT_MARK), `${new Date().toISOString()}\n${done.join('\n')}\n`);
  log.info('old weekly files rebuilt (plain ASCII, operators named)', { files: done.length, kept: KEEP_DIR });
}

export function startFleetExport(): void {
  const run = () => {
    rebuildOldExportsOnce()
      .catch((err) => log.warn('old weekly files not rebuilt', { err: String(err) }))
      .then(() => exportFinishedFleetWeeks())
      .catch((err) => log.warn('fleet export failed', { err: String(err) }));
  };
  setTimeout(run, 90_000).unref(); // after the register's first writes
  cron.schedule('20 0 * * *', run, { timezone: 'Europe/Bucharest' });
}

// For previews: the current week, as of now.
export async function currentWeek(): Promise<string> {
  const r = await db.execute<{ week: string }>(sql.raw(`SELECT ${WEEK_OF('now()')} AS week`));
  return r.rows[0]!.week;
}
