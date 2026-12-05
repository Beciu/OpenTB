// The weekly public files (services/acExport, services/fleetExport), for
// the data repository's scheduled GitHub workflow to copy:
//   GET /api/v1/exports                    { "ac-reports": [...], "heating-reports": [...], "fleet": [...], "parc": [...] }
//   GET /api/v1/exports/fleet/2026-W44.csv the file itself
//   GET /api/v1/exports/parc/parc_stb_2026-W49.csv   the weekly fleet list (services/parcExport; older files are daily, parc_stb_14.11.2026.csv)
// Only finished weeks' files and the parc files, by their exact names;
// nothing else in local-data is reachable from here.

import fs from 'node:fs';
import path from 'node:path';
import { Hono } from 'hono';
import { config } from '../config.js';
import { PARC_NAME } from '../services/parcExport.js';

export const exportsRouter = new Hono();

const KINDS = ['ac-reports', 'heating-reports', 'fleet', 'parc'] as const;
const WEEKLY = /^\d{4}-W\d{2}\.(csv|xlsx)$/;
const nameOk = (kind: string, n: string) => (kind === 'parc' ? PARC_NAME : WEEKLY).test(n);
const TYPE: Record<string, string> = {
  csv: 'text/csv; charset=us-ascii',
  xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
};
const dirOf = (kind: string) => path.join(config.localDataDir, 'exports', kind);

exportsRouter.get('/exports', async (c) => {
  const out: Record<string, string[]> = {};
  for (const kind of KINDS) {
    const names = await fs.promises.readdir(dirOf(kind)).catch(() => [] as string[]);
    out[kind] = names.filter((n) => nameOk(kind, n)).sort();
  }
  c.header('Cache-Control', 'no-store');
  return c.json(out);
});

exportsRouter.get('/exports/:kind/:file', async (c) => {
  const { kind, file } = c.req.param();
  if (!(KINDS as readonly string[]).includes(kind) || !nameOk(kind, file)) return c.json({ error: 'NOT_FOUND' }, 404);
  const data = await fs.promises.readFile(path.join(dirOf(kind), file)).catch(() => null);
  if (!data) return c.json({ error: 'NOT_FOUND' }, 404);
  c.header('Content-Type', TYPE[file.split('.').pop()!]!);
  c.header('Content-Disposition', `attachment; filename="${file}"`);
  c.header('Cache-Control', 'no-store');
  return c.body(new Uint8Array(data));
});
