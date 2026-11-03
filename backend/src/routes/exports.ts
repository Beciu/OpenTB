// The weekly public files (services/acExport, services/fleetExport), for
// the data repository's scheduled GitHub workflow to copy:
//   GET /api/v1/exports                    { "ac-reports": [...], "fleet": [...] }
//   GET /api/v1/exports/fleet/2026-W44.csv the file itself
// Only finished weeks' files, by their exact names; nothing else in
// local-data is reachable from here.

import fs from 'node:fs';
import path from 'node:path';
import { Hono } from 'hono';
import { config } from '../config.js';

export const exportsRouter = new Hono();

const KINDS = ['ac-reports', 'fleet'] as const;
const NAME = /^\d{4}-W\d{2}\.(csv|xlsx)$/;
const TYPE: Record<string, string> = {
  csv: 'text/csv; charset=us-ascii',
  xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
};
const dirOf = (kind: string) => path.join(config.localDataDir, 'exports', kind);

exportsRouter.get('/exports', async (c) => {
  const out: Record<string, string[]> = {};
  for (const kind of KINDS) {
    const names = await fs.promises.readdir(dirOf(kind)).catch(() => [] as string[]);
    out[kind] = names.filter((n) => NAME.test(n)).sort();
  }
  c.header('Cache-Control', 'no-store');
  return c.json(out);
});

exportsRouter.get('/exports/:kind/:file', async (c) => {
  const { kind, file } = c.req.param();
  if (!(KINDS as readonly string[]).includes(kind) || !NAME.test(file)) return c.json({ error: 'NOT_FOUND' }, 404);
  const data = await fs.promises.readFile(path.join(dirOf(kind), file)).catch(() => null);
  if (!data) return c.json({ error: 'NOT_FOUND' }, 404);
  c.header('Content-Type', TYPE[file.split('.').pop()!]!);
  c.header('Content-Disposition', `attachment; filename="${file}"`);
  c.header('Cache-Control', 'no-store');
  return c.body(new Uint8Array(data));
});
