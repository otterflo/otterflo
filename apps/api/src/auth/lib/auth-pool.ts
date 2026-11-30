// Better Auth's Postgres pool. Framework-free.
import { APIError } from 'better-auth/api';
import pg from 'pg';
import type { PgConnection } from '../../database/lib/database-connection.js';
import { guardPool, IDLE_IN_TRANSACTION_TIMEOUT_MS, isPoolTimeout, POOL_ACQUIRE_TIMEOUT_MS } from '../../database/lib/pg-pool.js';

/** Connections in Better Auth's pool. Each request holds at most one (auth.options.ts, `latestWorkspaceId`). */
export const AUTH_POOL_SIZE = 10;

export const DATABASE_BUSY = 'The database is busy. Try again in a moment.';

/**
 * A pool whose acquire timeout is a Better Auth error with status 503: Better Auth's routes then
 * answer `503` like the rest of the API (contracts/product-api.md, "Errors"), not the bare 500
 * Better Auth makes of errors it doesn't know.
 */
class AuthPool extends pg.Pool {
  override connect(): Promise<pg.PoolClient>;
  override connect(callback: (err: Error | undefined, client: pg.PoolClient | undefined, done: (release?: unknown) => void) => void): void;
  override connect(callback?: (err: Error | undefined, client: pg.PoolClient | undefined, done: (release?: unknown) => void) => void): Promise<pg.PoolClient> | void {
    if (callback) return super.connect(callback);
    return super.connect().catch((error: unknown) => {
      if (isPoolTimeout(error)) throw new APIError('SERVICE_UNAVAILABLE', { code: 'UNAVAILABLE', message: DATABASE_BUSY, cause: error });
      throw error;
    });
  }
}

/** Better Auth's pool: fails fast when full, ends stuck transactions, and survives dropped connections. */
export function createAuthPool(connection: PgConnection, log: (message: string) => void): pg.Pool {
  return guardPool(
    new AuthPool({
      ...connection,
      max: AUTH_POOL_SIZE,
      application_name: 'otterflo-api-auth',
      connectionTimeoutMillis: POOL_ACQUIRE_TIMEOUT_MS,
      idle_in_transaction_session_timeout: IDLE_IN_TRANSACTION_TIMEOUT_MS,
    }),
    log,
  );
}
