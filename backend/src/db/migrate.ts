// Standalone CLI: `npm run db:migrate`. The same `runMigrations` function is
// also called from index.ts at backend startup so a `docker compose pull && up`
// converges to the latest schema with no manual step.

import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { migrate } from 'drizzle-orm/node-postgres/migrator';
import { db, pool } from './client.js';
import { log } from '../log.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));

// At runtime the compiled JS lives at dist/db/migrate.js; the migrations
// directory is shipped alongside dist as drizzle/. We resolve it relative
// to the source root either way.
const migrationsFolder = path.resolve(__dirname, '../../drizzle');

export async function runMigrations(): Promise<void> {
  const t0 = Date.now();
  await migrate(db, { migrationsFolder });
  log.info('migrations applied', { folder: migrationsFolder, ms: Date.now() - t0 });
}

// CLI entrypoint
const invokedDirectly =
  import.meta.url === `file://${process.argv[1]}` ||
  process.argv[1]?.endsWith('migrate.ts') ||
  process.argv[1]?.endsWith('migrate.js');

if (invokedDirectly) {
  runMigrations()
    .then(() => pool.end())
    .then(() => process.exit(0))
    .catch((err) => {
      log.error('migration failed', { err: String(err), stack: err instanceof Error ? err.stack : undefined });
      pool.end().finally(() => process.exit(1));
    });
}
