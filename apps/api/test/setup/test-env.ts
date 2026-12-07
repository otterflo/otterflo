// Settings shared by the e2e global setup and the suites. Postgres and Redis come from
// `make infra`; the suites use their own databases and Redis database 15.

export const E2E_ADMIN_DATABASE_URL =
  process.env.E2E_ADMIN_DATABASE_URL ?? 'postgres://otterflo:otterflo@localhost:4332/postgres';
// Parallel runs (several people or agents) set E2E_DATABASE_NAME and E2E_REDIS_URL to their own.
/** The database the global setup makes and migrates once; every suite file runs on a copy of it. */
export const E2E_TEMPLATE_DATABASE_NAME = process.env.E2E_DATABASE_NAME ?? 'otterflo_api_test';
/** The copies' names start with this: the global setup drops them all before and after a run. */
export const E2E_FILE_DATABASE_PREFIX = `${E2E_TEMPLATE_DATABASE_NAME}__file_`;
/**
 * The database of this suite file: in a test worker, its own copy of the template, made by
 * test/setup/file-state.ts before the file runs, so no suite sees rows another left (a sweep over
 * the whole database, a deployment's day of spend). Vitest gives each file's worker its own
 * VITEST_WORKER_ID. Outside a worker (the global setup), the template.
 */
export const E2E_DATABASE_NAME = process.env.VITEST_WORKER_ID ? `${E2E_FILE_DATABASE_PREFIX}${process.env.VITEST_WORKER_ID}` : E2E_TEMPLATE_DATABASE_NAME;
export const E2E_DATABASE_URL = databaseUrl(E2E_DATABASE_NAME);
export const E2E_TEMPLATE_DATABASE_URL = databaseUrl(E2E_TEMPLATE_DATABASE_NAME);
export const E2E_REDIS_URL = process.env.E2E_REDIS_URL ?? 'redis://localhost:4379/15';

export const WEB_ORIGIN = 'http://localhost:4301';
export const SERVICE_TOKEN = 'e2e-service-token';

function databaseUrl(name: string): string {
  const url = new URL(E2E_ADMIN_DATABASE_URL);
  url.pathname = `/${name}`;
  return url.toString();
}
