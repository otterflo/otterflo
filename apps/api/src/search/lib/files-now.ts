// Where files are now, by their node, from the search index (contracts/search.md, "Index").
// Framework-free.
import { isUuid } from '../../common/lib/ids.js';

/** Where a file of a team folder is now. */
export interface FileNow {
  path: string;
  rootId: string;
}

/**
 * Where these files are now. The index holds every file of a team folder that is there, binary and
 * large ones too, so one that isn't in the answer was deleted, lives in someone's Private, or is so
 * new that the index doesn't have it yet. With `rootIds`, only those in these folders.
 */
export async function filesNow(
  query: (sql: string, params: unknown[]) => Promise<unknown>,
  workspaceId: string,
  nodeIds: readonly string[],
  rootIds?: readonly string[],
): Promise<Map<string, FileNow>> {
  const ids = [...new Set(nodeIds)].filter(isUuid);
  if (!ids.length || rootIds?.length === 0) return new Map();
  const rows = (await query(
    `SELECT "node_id", "root_id", "path" FROM "search_documents"
     WHERE "node_id" = ANY($1::uuid[]) AND "workspace_id" = $2 AND "kind" IN ('file', 'task') AND "part" = 0 AND "path" IS NOT NULL${rootIds ? ' AND "root_id" = ANY($3::uuid[])' : ''}`,
    rootIds ? [ids, workspaceId, [...rootIds]] : [ids, workspaceId],
  )) as Array<{ node_id: string; root_id: string; path: string }>;
  return new Map(rows.map((row) => [row.node_id, { path: row.path, rootId: row.root_id }]));
}
