import type { Config } from 'drizzle-kit';

const url =
  process.env.DATABASE_URL ?? 'postgresql://natb:change-me@localhost:5432/natb';

export default {
  schema: './src/db/schema.ts',
  out: './drizzle',
  dialect: 'postgresql',
  dbCredentials: { url },
  verbose: true,
  strict: true,
} satisfies Config;
