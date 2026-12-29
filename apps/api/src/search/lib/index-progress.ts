// How far the search index is with a workspace's changes (contracts/search.md, "Freshness").
// Framework-free: it takes the query function.
import { isApplied, rangesOf } from './grep-watermark.js';

/**
 * Whether the index has the workspace's changes up to this one (storage's cursor). Once it has, a
 * file saved before it that the index doesn't know (`filesNow`) is gone, or in someone's Private.
 */
export async function indexHas(query: (sql: string, params: unknown[]) => Promise<unknown>, workspaceId: string, cursor: number): Promise<boolean> {
  // A first backfill sets `grep_seq` as it starts: that counts once it is over.
  const [row] = (await query(
    `SELECT CASE WHEN "index_version" > 0 THEN "grep_seq" END AS "seq", "grep_done" AS "done" FROM "search_state" WHERE "workspace_id" = $1`,
    [workspaceId],
  )) as Array<{ seq: string | null; done: unknown }>;
  return !!row && isApplied({ seq: row.seq === null ? null : Number(row.seq), done: rangesOf(row.done) }, cursor);
}
