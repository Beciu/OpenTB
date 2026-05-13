import pg from 'pg';
import { drizzle } from 'drizzle-orm/node-postgres';
import { config } from '../config.js';
import { log } from '../log.js';
import * as schema from './schema.js';

if (!config.databaseUrl) {
  throw new Error(
    'DATABASE_URL is not set. The backend requires a Postgres connection. ' +
      'Set DATABASE_URL=postgresql://user:pass@host:port/db in the environment.',
  );
}

// One pool per process. Drizzle wraps it; transactions are scoped through `db.transaction()`.
export const pool = new pg.Pool({
  connectionString: config.databaseUrl,
  // mo-bi.ro polling + arrivals queries can be bursty when many users hit a stop.
  // 10 connections is plenty for this workload; bump if you observe queueing.
  max: 10,
  idleTimeoutMillis: 30_000,
  connectionTimeoutMillis: 10_000,
});

pool.on('error', (err) => {
  log.error('postgres pool error', { err: String(err) });
});

export const db = drizzle(pool, { schema });
export type DB = typeof db;
