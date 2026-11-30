// Settings shared by the e2e global setup and the suites. Postgres and Redis come from
// `make infra`; the suites use their own database and Redis database 15.

export const E2E_ADMIN_DATABASE_URL =
  process.env.E2E_ADMIN_DATABASE_URL ?? 'postgres://otterflo:otterflo@localhost:4332/postgres';
// Parallel runs (several people or agents) set E2E_DATABASE_NAME and E2E_REDIS_URL to their own.
export const E2E_DATABASE_NAME = process.env.E2E_DATABASE_NAME ?? 'otterflo_api_test';
export const E2E_DATABASE_URL = (() => {
  const url = new URL(E2E_ADMIN_DATABASE_URL);
  url.pathname = `/${E2E_DATABASE_NAME}`;
  return url.toString();
})();
export const E2E_REDIS_URL = process.env.E2E_REDIS_URL ?? 'redis://localhost:4379/15';

export const WEB_ORIGIN = 'http://localhost:4301';
export const SERVICE_TOKEN = 'e2e-service-token';
