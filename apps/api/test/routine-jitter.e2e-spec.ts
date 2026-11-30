// Routine jitter (contracts/routines.md, "Schedule"): the scheduler's SQL gives each routine the
// same delay as lib/jitter.ts, so the claim and the slot check agree.
import { randomUUID } from 'node:crypto';
import pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { jitterSeconds, jitterSql } from '../src/routines/lib/jitter.js';
import { E2E_DATABASE_URL } from './setup/test-env.js';

describe('routine jitter in Postgres (e2e)', () => {
  let db: pg.Pool;
  beforeAll(() => {
    db = new pg.Pool({ connectionString: E2E_DATABASE_URL, max: 1 });
  });
  afterAll(async () => {
    await db.end();
  });

  it('gives every routine the delay the scheduler checks its slots with', async () => {
    const ids = Array.from({ length: 50 }, () => randomUUID().toUpperCase());
    const { rows } = await db.query(`SELECT id::text AS id, ${jitterSql('id', 120)} AS delay FROM unnest($1::uuid[]) AS id`, [ids]);
    expect(rows).toHaveLength(50);
    for (const row of rows as Array<{ id: string; delay: number }>) {
      expect(row.delay).toBe(jitterSeconds(row.id, 120));
      expect(row.delay).toBeGreaterThanOrEqual(0);
      expect(row.delay).toBeLessThan(120);
    }
  });
});
