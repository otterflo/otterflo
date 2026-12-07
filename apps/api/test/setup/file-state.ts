// Runs before each e2e suite file, in its worker: the file's own database, a copy of the migrated
// template (test/setup/global-setup.ts), and an empty Redis database. Suites run one at a time, so
// what one file leaves (a lead still waiting, a day of included spend, a runner's report, stream
// entries) never reaches the next: a sweep over the whole database counts only this file's rows.
import { Redis } from 'ioredis';
import pg from 'pg';
import { E2E_ADMIN_DATABASE_URL, E2E_DATABASE_NAME, E2E_REDIS_URL, E2E_TEMPLATE_DATABASE_NAME } from './test-env.js';

const admin = new pg.Client({ connectionString: E2E_ADMIN_DATABASE_URL });
await admin.connect();
try {
  // Made once per worker: a worker that runs several files (without isolation) keeps its copy.
  const made = await admin.query(`SELECT 1 FROM "pg_database" WHERE "datname" = $1`, [E2E_DATABASE_NAME]);
  if (!made.rowCount) {
    // WAL_LOG (the default) copies a small database in about a tenth of a second; FILE_COPY waits for a checkpoint.
    await admin.query(`CREATE DATABASE "${E2E_DATABASE_NAME}" TEMPLATE "${E2E_TEMPLATE_DATABASE_NAME}" STRATEGY WAL_LOG`);
    const redis = new Redis(E2E_REDIS_URL, { maxRetriesPerRequest: 1 });
    try {
      await redis.flushdb();
    } finally {
      redis.disconnect();
    }
  }
} finally {
  await admin.end();
}
