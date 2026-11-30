// Settings and guards for every Postgres pool the API makes (Better Auth's, TypeORM's).
// Framework-free.
import type { Pool, PoolClient } from 'pg';

/**
 * How long a request waits for a pooled connection before it fails: a full pool answers `503`
 * `unavailable` within seconds instead of hanging (contracts/product-api.md, "Errors").
 */
export const POOL_ACQUIRE_TIMEOUT_MS = 5_000;

/**
 * The server ends a session left idle inside a transaction this long. Nothing the API does keeps
 * a transaction open that long, so one is a bug or a stuck request; ending it frees its
 * connection (and its locks) instead of keeping them for good.
 */
export const IDLE_IN_TRANSACTION_TIMEOUT_MS = 60_000;

/** pg-pool's error when no connection came free within the acquire timeout. */
export function isPoolTimeout(error: unknown): boolean {
  const message = error instanceof Error ? error.message : typeof error === 'string' ? error : '';
  return /timeout exceeded when trying to connect/i.test(message);
}

/**
 * Keeps a dropped connection from crashing the process. pg emits `error` on a client whose
 * connection the server ended (a restart, `pg_terminate_backend`, a network drop); with no
 * listener, Node throws it. pg-pool listens only while a client is idle, so a client checked out
 * (say, inside a transaction) had none. Every client gets a listener for its whole life here, and
 * the pool one for idle clients. The query that was running fails on its own and is answered as
 * an error; the pool drops the dead client and connects a new one next time.
 */
export function guardPool(pool: Pool, log: (message: string) => void): Pool {
  pool.on('error', (error) => log(`Postgres pool: an idle connection failed (${error.message}); it was dropped.`));
  pool.on('connect', (client: PoolClient) => {
    client.on('error', (error) => log(`Postgres pool: a connection failed (${error.message}); it is dropped once released.`));
  });
  return pool;
}
