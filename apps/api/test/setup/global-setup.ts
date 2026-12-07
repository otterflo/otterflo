// Runs once before the e2e suites: a fresh, migrated template database (with the same
// `pnpm db:migrate` the Docker deps job runs), which each suite file copies for itself
// (test/setup/file-state.ts), and an empty Redis database. The copies are dropped after the run.
import { execFileSync } from 'node:child_process';
import { Redis } from 'ioredis';
import pg from 'pg';
import { E2E_ADMIN_DATABASE_URL, E2E_FILE_DATABASE_PREFIX, E2E_REDIS_URL, E2E_TEMPLATE_DATABASE_NAME, E2E_TEMPLATE_DATABASE_URL } from './test-env.js';

export default async function setup(): Promise<() => Promise<void>> {
  const admin = new pg.Client({ connectionString: E2E_ADMIN_DATABASE_URL });
  try {
    await admin.connect();
  } catch (error) {
    throw new Error(`Postgres is not reachable at ${E2E_ADMIN_DATABASE_URL}. Run \`make infra\` first. (${String(error)})`);
  }
  await dropCopies(admin);
  await admin.query(`DROP DATABASE IF EXISTS ${E2E_TEMPLATE_DATABASE_NAME} WITH (FORCE)`);
  await admin.query(`CREATE DATABASE ${E2E_TEMPLATE_DATABASE_NAME}`);
  await admin.end();

  execFileSync('pnpm', ['db:migrate'], {
    cwd: new URL('../..', import.meta.url),
    env: { ...process.env, DATABASE_URL: E2E_TEMPLATE_DATABASE_URL },
    stdio: 'pipe',
  });

  const redis = new Redis(E2E_REDIS_URL, { lazyConnect: true, maxRetriesPerRequest: 1 });
  try {
    await redis.connect();
    await redis.flushdb();
  } catch (error) {
    throw new Error(`Redis is not reachable at ${E2E_REDIS_URL}. Run \`make infra\` first. (${String(error)})`);
  } finally {
    redis.disconnect();
  }

  return async () => {
    const after = new pg.Client({ connectionString: E2E_ADMIN_DATABASE_URL });
    await after.connect();
    try {
      await dropCopies(after);
    } finally {
      await after.end();
    }
  };
}

/** Drops the suite files' copies of the template, a run's before it starts (one that crashed left them) and after it. */
async function dropCopies(admin: pg.Client): Promise<void> {
  const { rows } = await admin.query<{ datname: string }>(`SELECT "datname" FROM "pg_database" WHERE starts_with("datname", $1)`, [E2E_FILE_DATABASE_PREFIX]);
  for (const { datname } of rows) await admin.query(`DROP DATABASE IF EXISTS "${datname}" WITH (FORCE)`);
}
