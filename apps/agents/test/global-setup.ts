// Runs once before the run tests: a fresh database and an empty Redis database.
import { Redis } from 'ioredis';
import pg from 'pg';
import { TEST_ADMIN_DATABASE_URL, TEST_DATABASE_NAME, TEST_REDIS_URL } from './test-env.js';

export default async function setup(): Promise<void> {
  const admin = new pg.Client({ connectionString: TEST_ADMIN_DATABASE_URL });
  try {
    await admin.connect();
  } catch (error) {
    throw new Error(`Postgres is not reachable at ${TEST_ADMIN_DATABASE_URL}. Run \`make infra\` first. (${String(error)})`);
  }
  await admin.query(`DROP DATABASE IF EXISTS ${TEST_DATABASE_NAME} WITH (FORCE)`);
  await admin.query(`CREATE DATABASE ${TEST_DATABASE_NAME}`);
  await admin.end();

  const redis = new Redis(TEST_REDIS_URL, { lazyConnect: true, maxRetriesPerRequest: 1 });
  try {
    await redis.connect();
    await redis.flushdb();
  } catch (error) {
    throw new Error(`Redis is not reachable at ${TEST_REDIS_URL}. Run \`make infra\` first. (${String(error)})`);
  } finally {
    redis.disconnect();
  }
}
