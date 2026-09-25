// Hash-gated CSV seeds for the static fleet tables. Each CSV is sha256'd
// and compared to seed_meta — unchanged ⇒ skip; otherwise reconcile in a
// transaction (delete rows missing from CSV, upsert the rest).
// Three files: vehicles.csv (per fleet#), ranges.csv (per id-range),
// modele.csv (per model attributes). Operator-managed tables aren't
// touched here.

import fs from 'node:fs/promises';
import path from 'node:path';
import crypto from 'node:crypto';
import { parse as parseCsv } from 'csv-parse/sync';
import { sql, eq } from 'drizzle-orm';
import { config } from '../config.js';
import { log } from '../log.js';
import { db } from '../db/client.js';
import {
  vehicleModels,
  vehicleRanges,
  modelAttributes,
  seedMeta,
} from '../db/schema.js';

type CsvFn<TRow> = (raw: Buffer) => TRow[];

async function readAndHash(filename: string): Promise<{ raw: Buffer; hash: string } | null> {
  const p = path.join(config.staticDataDir, filename);
  try {
    const raw = await fs.readFile(p);
    const hash = crypto.createHash('sha256').update(raw).digest('hex');
    return { raw, hash };
  } catch (err) {
    log.error('seed CSV missing, skipping', { path: p, err: String(err) });
    return null;
  }
}

async function getMeta(): Promise<typeof seedMeta.$inferSelect | undefined> {
  const rows = await db.select().from(seedMeta).where(eq(seedMeta.id, 1)).limit(1);
  return rows[0];
}

/* -------------------------------- vehicles.csv ------------------------------ */

type VehicleRow = {
  fleetNo: string;
  transportType: string;
  model: string;
  subModel: string | null;
  originalModel: string | null;
  registration: string | null;
  yearBuilt: number | null;
  depot: string | null;
  history: string | null;
  notes: string | null;
};

const parseVehicles: CsvFn<VehicleRow> = (raw) => {
  const parsed = parseCsv(raw.toString('utf8'), {
    columns: true,
    skip_empty_lines: true,
    relax_quotes: true,
    relax_column_count: true,
    trim: true,
  }) as Array<Record<string, string>>;
  const out: VehicleRow[] = [];
  for (const r of parsed) {
    const fleetNo = (r.fleet_no ?? '').trim();
    const model = (r.model ?? '').trim();
    if (!fleetNo || !model) continue;
    const yearStr = (r.year_built ?? '').trim();
    out.push({
      fleetNo,
      transportType: (r.transport_type ?? 'tram').trim().toLowerCase() || 'tram',
      model,
      subModel: (r.sub_model ?? '').trim() || null,
      originalModel: (r.original_model ?? '').trim() || null,
      registration: (r.registration ?? '').trim() || null,
      yearBuilt: /^\d{4}$/.test(yearStr) ? parseInt(yearStr, 10) : null,
      depot: (r.depot ?? '').trim() || null,
      history: (r.history ?? '').trim() || null,
      notes: (r.notes ?? '').trim() || null,
    });
  }
  return out;
};

async function seedVehicles(): Promise<void> {
  const t0 = Date.now();
  const data = await readAndHash('vehicles.csv');
  if (!data) return;
  const rows = parseVehicles(data.raw);

  const meta = await getMeta();
  if (meta?.vehicleModelsCsvSha256 === data.hash) {
    log.info('vehicle_models seed up-to-date (hash unchanged)', {
      hash: data.hash,
      rows: rows.length,
    });
    return;
  }

  const fleetNos = rows.map((r) => r.fleetNo);
  await db.transaction(async (tx) => {
    if (fleetNos.length > 0) {
      await tx.execute(sql`
        DELETE FROM ${vehicleModels}
        WHERE ${vehicleModels.fleetNo} NOT IN (${sql.join(fleetNos.map((n) => sql`${n}`), sql`, `)})
      `);
    } else {
      await tx.execute(sql`DELETE FROM ${vehicleModels}`);
    }
    const batch = 5000;
    for (let i = 0; i < rows.length; i += batch) {
      const slice = rows.slice(i, i + batch);
      await tx
        .insert(vehicleModels)
        .values(slice)
        .onConflictDoUpdate({
          target: vehicleModels.fleetNo,
          set: {
            transportType: sql`EXCLUDED.transport_type`,
            model: sql`EXCLUDED.model`,
            subModel: sql`EXCLUDED.sub_model`,
            originalModel: sql`EXCLUDED.original_model`,
            registration: sql`EXCLUDED.registration`,
            yearBuilt: sql`EXCLUDED.year_built`,
            depot: sql`EXCLUDED.depot`,
            history: sql`EXCLUDED.history`,
            notes: sql`EXCLUDED.notes`,
            importedAt: new Date(),
          },
        });
    }
    await tx
      .insert(seedMeta)
      .values({ id: 1, vehicleModelsCsvSha256: data.hash })
      .onConflictDoUpdate({
        target: seedMeta.id,
        set: {
          vehicleModelsCsvSha256: data.hash,
          updatedAt: new Date(),
        },
      });
  });
  log.info('vehicle_models seed applied', {
    rows: rows.length,
    hash: data.hash,
    ms: Date.now() - t0,
  });
}

/* --------------------------------- ranges.csv ------------------------------- */

type RangeRow = {
  minFleet: number;
  maxFleet: number;
  model: string;
  transportType: string;
};

const parseRanges: CsvFn<RangeRow> = (raw) => {
  const parsed = parseCsv(raw.toString('utf8'), {
    columns: true,
    skip_empty_lines: true,
    trim: true,
  }) as Array<Record<string, string>>;
  const out: RangeRow[] = [];
  for (const r of parsed) {
    const min = parseInt(r.min ?? '', 10);
    const max = parseInt(r.max ?? '', 10);
    const model = (r.model ?? '').trim();
    const transportType = (r.transport_type ?? '').trim().toLowerCase();
    if (!Number.isFinite(min) || !Number.isFinite(max) || !model || !transportType) continue;
    if (min > max) {
      log.warn('ranges.csv: skipping inverted range', { min, max, model });
      continue;
    }
    out.push({ minFleet: min, maxFleet: max, model, transportType });
  }
  return out;
};

async function seedRanges(): Promise<void> {
  const t0 = Date.now();
  const data = await readAndHash('ranges.csv');
  if (!data) return;
  const rows = parseRanges(data.raw);

  const meta = await getMeta();
  if (meta?.vehicleRangesCsvSha256 === data.hash) {
    log.info('vehicle_ranges seed up-to-date (hash unchanged)', {
      hash: data.hash,
      rows: rows.length,
    });
    return;
  }

  await db.transaction(async (tx) => {
    // Range table is small (~12 rows) — TRUNCATE+INSERT is simpler and
    // still atomic from a reader's perspective.
    await tx.execute(sql`DELETE FROM ${vehicleRanges}`);
    if (rows.length > 0) {
      await tx.insert(vehicleRanges).values(rows);
    }
    await tx
      .insert(seedMeta)
      .values({ id: 1, vehicleRangesCsvSha256: data.hash })
      .onConflictDoUpdate({
        target: seedMeta.id,
        set: {
          vehicleRangesCsvSha256: data.hash,
          updatedAt: new Date(),
        },
      });
  });
  log.info('vehicle_ranges seed applied', {
    rows: rows.length,
    hash: data.hash,
    ms: Date.now() - t0,
  });
}

/* -------------------------------- modele.csv -------------------------------- */

type AttrRow = {
  model: string;
  hasAc: boolean;
  notes: string | null;
};

const parseModele: CsvFn<AttrRow> = (raw) => {
  const parsed = parseCsv(raw.toString('utf8'), {
    columns: true,
    skip_empty_lines: true,
    trim: true,
  }) as Array<Record<string, string>>;
  const out: AttrRow[] = [];
  for (const r of parsed) {
    const model = (r.model ?? '').trim();
    if (!model) continue;
    out.push({
      model,
      hasAc: /^(true|1|yes|y|t)$/i.test((r.has_ac ?? 'true').trim()),
      notes: (r.notes ?? '').trim() || null,
    });
  }
  return out;
};

async function seedModele(): Promise<void> {
  const t0 = Date.now();
  const data = await readAndHash('modele.csv');
  if (!data) return;
  const rows = parseModele(data.raw);

  const meta = await getMeta();
  if (meta?.modelAttributesCsvSha256 === data.hash) {
    log.info('model_attributes seed up-to-date (hash unchanged)', {
      hash: data.hash,
      rows: rows.length,
    });
    return;
  }

  const models = rows.map((r) => r.model);
  await db.transaction(async (tx) => {
    if (models.length > 0) {
      await tx.execute(sql`
        DELETE FROM ${modelAttributes}
        WHERE ${modelAttributes.model} NOT IN (${sql.join(models.map((m) => sql`${m}`), sql`, `)})
      `);
    } else {
      await tx.execute(sql`DELETE FROM ${modelAttributes}`);
    }
    if (rows.length > 0) {
      await tx
        .insert(modelAttributes)
        .values(rows)
        .onConflictDoUpdate({
          target: modelAttributes.model,
          set: {
            hasAc: sql`EXCLUDED.has_ac`,
            notes: sql`EXCLUDED.notes`,
            importedAt: new Date(),
          },
        });
    }
    await tx
      .insert(seedMeta)
      .values({ id: 1, modelAttributesCsvSha256: data.hash })
      .onConflictDoUpdate({
        target: seedMeta.id,
        set: {
          modelAttributesCsvSha256: data.hash,
          updatedAt: new Date(),
        },
      });
  });
  log.info('model_attributes seed applied', {
    rows: rows.length,
    hash: data.hash,
    ms: Date.now() - t0,
  });
}

/* ------------------------------- entry point ------------------------------- */

export async function seedAll(): Promise<void> {
  // Sequential rather than parallel — they all touch seed_meta(id=1) and
  // each one's success is independent of the others. Sequential keeps log
  // output readable and avoids hash-update conflicts on the meta row.
  await seedVehicles();
  await seedRanges();
  await seedModele();
}
