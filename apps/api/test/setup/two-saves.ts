// Two saves of one thing at once, always in the same order: a request has read what it changes when
// another save goes through. What the request wasn't asked to change stays as that save left it.
import type pg from 'pg';
import { eventually, type TestApp } from './test-app.js';

/**
 * Sends a request and saves something else while it runs. `hold` takes a lock the request runs into
 * after it first read the row (a table it reads next, or the row it is about to write). Once the
 * request waits for it, `other` makes its change, and both let go together. Returns the answer.
 */
export async function savedMeanwhile<T>(t: TestApp, hold: string, other: (db: pg.PoolClient) => Promise<unknown>, send: () => PromiseLike<T>): Promise<T> {
  const db = await t.db.connect();
  try {
    await db.query('BEGIN');
    await db.query(hold);
    const [{ pid }] = (await db.query<{ pid: number }>('SELECT pg_backend_pid() AS pid')).rows as [{ pid: number }];
    // A supertest request goes out when it is awaited: this sends it now.
    const answer = Promise.resolve(send());
    answer.catch(() => undefined);
    await eventually(async () => ((await t.db.query('SELECT 1 FROM pg_stat_activity WHERE $1 = ANY(pg_blocking_pids(pid))', [pid])).rowCount ? true : undefined));
    await other(db);
    await db.query('COMMIT');
    return await answer;
  } catch (error) {
    await db.query('ROLLBACK').catch(() => undefined);
    throw error;
  } finally {
    db.release();
  }
}

/** Waits until a request has answered, or waits for a lock with `waiting` of them in all. */
export async function answeredOrWaiting(t: TestApp, request: Promise<unknown>, waiting: number): Promise<void> {
  let answered = false;
  void request.catch(() => undefined).then(() => (answered = true));
  await eventually(async () => {
    const blocked = await t.db.query('SELECT 1 FROM pg_stat_activity WHERE datname = current_database() AND cardinality(pg_blocking_pids(pid)) > 0');
    return answered || blocked.rowCount! >= waiting ? true : undefined;
  });
}
