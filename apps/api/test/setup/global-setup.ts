// Runs once before the e2e suites: a fresh, migrated database (with the same `pnpm db:migrate`
// the Docker deps job runs) and an empty Redis database.
import { execFileSync } from 'node:child_process';
import { Redis } from 'ioredis';
import pg from 'pg';
import { E2E_ADMIN_DATABASE_URL, E2E_DATABASE_NAME, E2E_DATABASE_URL, E2E_REDIS_URL } from './test-env.js';

export default async function setup(): Promise<void> {
  const admin = new pg.Client({ connectionString: E2E_ADMIN_DATABASE_URL });
  try {
    await admin.connect();
  } catch (error) {
    throw new Error(`Postgres is not reachable at ${E2E_ADMIN_DATABASE_URL}. Run \`make infra\` first. (${String(error)})`);
  }
  await admin.query(`DROP DATABASE IF EXISTS ${E2E_DATABASE_NAME} WITH (FORCE)`);
  await admin.query(`CREATE DATABASE ${E2E_DATABASE_NAME}`);
  await admin.end();

  execFileSync('pnpm', ['db:migrate'], {
    cwd: new URL('../..', import.meta.url),
    env: { ...process.env, DATABASE_URL: E2E_DATABASE_URL },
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
}
