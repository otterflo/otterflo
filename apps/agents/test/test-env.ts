// Settings shared by the run tests' global setup and the suites. Postgres and Redis come from
// `make infra`; the tests use their own database and Redis database 13.

export const TEST_ADMIN_DATABASE_URL =
  process.env.AGENTS_TEST_ADMIN_DATABASE_URL ?? 'postgres://otterflo:otterflo@localhost:4332/postgres';
// Parallel runs (several people or agents) set AGENTS_TEST_DATABASE_NAME and AGENTS_TEST_REDIS_URL to their own.
export const TEST_DATABASE_NAME = process.env.AGENTS_TEST_DATABASE_NAME ?? 'otterflo_agents_test';
export const TEST_DATABASE_URL = (() => {
  const url = new URL(TEST_ADMIN_DATABASE_URL);
  url.pathname = `/${TEST_DATABASE_NAME}`;
  return url.toString();
})();
export const TEST_REDIS_URL = process.env.AGENTS_TEST_REDIS_URL ?? 'redis://localhost:4379/13';
export const SERVICE_TOKEN = 'agents-test-service-token';
