import { Injectable } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import type { DataSource } from 'typeorm';
import { isUuid } from '../../common/lib/ids.js';
import type { RunQuery } from '../lib/plugin-uses.js';
import { type SourceUse, usesOfKeys } from '../lib/source-uses.js';

/** What the agents a run started used, as reading their results counts it. */
export interface HelperUses {
  /** Their tasks' team folders, and the share roots their runs recorded (their workspace view's, their own helpers' results). */
  roots: string[];
  /** The data sources their calls looked at, as which audience and levels. */
  sources: SourceUse[];
  /** The app accounts their calls picked, workspace accounts included. */
  accounts: string[];
  /** The helper asked for is one of the run's (always true when every helper was asked for). */
  found: boolean;
}

/**
 * What the agents a run started used (contracts/chat-sharing.md, "Hidden parts", "Results of the
 * agents a run started"): reading a helper's result counts as using it all, so the lead's later
 * parts hide from a reader who couldn't open it. Raw SQL on the swarm tables, so sharing needs no
 * import of the swarms module.
 */
@Injectable()
export class HelperUsesService {
  constructor(@InjectDataSource() private readonly dataSource: DataSource) {}

  /**
   * What a lead run's helpers that ended used, every run of theirs that ended counted: all of them
   * (`helper` null), or the one `helper` names, by its task's ID. Null when the run started none.
   * `query` reads on the caller's connection, inside its transaction.
   */
  async ofLead(leadRunId: string, helper: string | null, query?: RunQuery): Promise<HelperUses | null> {
    if (!isUuid(leadRunId)) return null;
    const run = query ?? ((sql: string, params: unknown[]) => this.dataSource.query(sql, params) as Promise<Array<Record<string, unknown>>>);
    const rows = (await run(
      `WITH "helpers" AS (
         SELECT h."run_ids", t."root_id" FROM "swarm_helpers" h
         JOIN "swarms" s ON s."id" = h."swarm_id"
         LEFT JOIN "teams" t ON t."id" = h."team_id"
         WHERE s."lead_run_id" = $1 AND ($2::text IS NULL OR upper(h."task_id") = upper($2::text))
       ), "ended" AS (
         SELECT h."root_id", r."id" AS "run_id" FROM "helpers" h JOIN "runs" r ON r."id" = ANY(h."run_ids") WHERE r."finished_at" IS NOT NULL
       )
       SELECT (SELECT count(*)::int FROM "helpers") AS "helpers",
         (SELECT COALESCE(array_agg(DISTINCT x."root"), '{}') FROM (
            SELECT e."root_id"::text AS "root" FROM "ended" e WHERE e."root_id" IS NOT NULL
            UNION SELECT u."root"::text FROM "run_roots" rr, unnest(rr."roots") AS u("root") WHERE rr."run_id" IN (SELECT "run_id" FROM "ended")
          ) x) AS "roots",
         (SELECT COALESCE(array_agg(DISTINCT k."key"), '{}') FROM (
            SELECT unnest(rr."sources") AS "key" FROM "run_roots" rr WHERE rr."run_id" IN (SELECT "run_id" FROM "ended")
            UNION SELECT c."source_id"::text || ':' || c."audience_key" || ':' || c."levels_id" FROM "run_source_calls" c WHERE c."run_id" IN (SELECT "run_id" FROM "ended")
          ) k) AS "sources",
         (SELECT COALESCE(array_agg(DISTINCT a."account"), '{}') FROM (
            SELECT p."account"::text AS "account" FROM "run_roots" rr, unnest(rr."plugins") AS p("account") WHERE rr."run_id" IN (SELECT "run_id" FROM "ended")
            UNION SELECT pc."account_id"::text FROM "plugin_calls" pc WHERE pc."run_id" IN (SELECT "run_id" FROM "ended") AND pc."account_id" IS NOT NULL
          ) a) AS "accounts"`,
      [leadRunId, helper?.trim() || null],
    )) as Array<{ helpers: number; roots: string[] | null; sources: string[] | null; accounts: string[] | null }>;
    const row = rows[0];
    if (!row) return null;
    if (!row.helpers) {
      if (helper === null) return null;
      // Not one of its helpers: the caller counts all of them instead (fail closed).
      return { roots: [], sources: [], accounts: [], found: false };
    }
    return {
      roots: (row.roots ?? []).filter(isUuid).sort(),
      sources: usesOfKeys(row.sources ?? []),
      accounts: (row.accounts ?? []).filter(isUuid).sort(),
      found: true,
    };
  }
}
