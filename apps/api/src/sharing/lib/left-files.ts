// Which of the files runs changed have left since: into someone's Private, or into a folder this
// reader can't open. A run keeps the paths they had then, and those aren't theirs to read any more.
// A deleted file stays told. Framework-free: it takes the query function.
import { isUuid } from '../../common/lib/ids.js';
import type { RunFileChanges } from '../../runs/lib/run-types.js';
import { filesNow } from '../../search/lib/files-now.js';

type Query = (sql: string, params: unknown[]) => Promise<unknown>;

/** What of a run says which files it changed. */
export interface RunFiles {
  id: string;
  startedBy: string;
  fileChanges: RunFileChanges | null;
}

/** The files a run changed, by the paths they had then: the counted ones, and the others whose ID is known. */
const filesOf = ({ fileChanges }: RunFiles): Array<{ path: string; nodeId: string }> =>
  fileChanges ? [...fileChanges.files, ...Object.entries(fileChanges.missingIds ?? {}).map(([path, nodeId]) => ({ path, nodeId }))] : [];

export type LeftFiles = ReadonlyMap<string, ReadonlySet<string>>;

/**
 * For each of these runs, the paths of its files that have left the reader's sight. None for
 * the person a run worked for: they were there. `canOpen` says whether the reader opens a share root.
 *
 * The search index has every file of a team folder that is there. Of one it doesn't have, the log's
 * newest line says whether it was deleted, or went somewhere by itself. A folder takes its files
 * along without a line of their own, so one whose newest line is older than a folder's move out of
 * a team folder counts as having gone with it.
 */
export async function filesThatLeft(query: Query, workspaceId: string, readerId: string, canOpen: (rootId: string) => boolean, runs: readonly RunFiles[]): Promise<LeftFiles> {
  const left = new Map<string, Set<string>>();
  const others = runs.filter((run) => run.startedBy !== readerId && filesOf(run).length);
  if (!others.length) return left;
  const nodeIds = [...new Set(others.flatMap((run) => filesOf(run).map((file) => file.nodeId)))].filter(isUuid);
  const now = await filesNow(query, workspaceId, nodeIds);
  const missing = nodeIds.filter((nodeId) => !now.has(nodeId));
  const lines = missing.length
    ? ((await query(
        `SELECT l."event" ->> 'nodeId' AS "node_id", l."event" ->> 'kind' AS "kind", l."event" ->> 'rootId' AS "root_id",
                EXISTS (SELECT 1 FROM "activity" m WHERE m."workspace_id" = $1 AND m."seq" > l."seq" AND m."event" ->> 'fromRootId' IS NOT NULL AND m."event" ->> 'nodeKind' = 'folder') AS "folder_left"
         FROM unnest($2::text[]) AS f("id") CROSS JOIN LATERAL (
           SELECT a."seq", a."event" FROM "activity" a WHERE a."workspace_id" = $1 AND a."event" ->> 'nodeId' = f."id" ORDER BY a."seq" DESC LIMIT 1
         ) l`,
        [workspaceId, missing],
      )) as Array<{ node_id: string; kind: string; root_id: string; folder_left: boolean }>)
    : [];
  const gone = new Set([
    ...[...now].flatMap(([nodeId, { rootId }]) => (canOpen(rootId) ? [] : [nodeId])),
    ...lines.flatMap((line) => (line.kind !== 'delete' && (line.folder_left || !canOpen(line.root_id)) ? [line.node_id] : [])),
  ]);
  for (const run of others) {
    const paths = filesOf(run).flatMap((file) => (gone.has(file.nodeId) ? [file.path] : []));
    if (paths.length) left.set(run.id, new Set(paths));
  }
  return left;
}

/** A run as it is answered, without the files that have left. */
export function withoutLeft<T extends { id: string; changedFiles: string[]; conflicts: string[] }>(run: T, left: LeftFiles): T {
  const paths = left.get(run.id);
  const stays = (path: string) => !paths?.has(path);
  return paths ? { ...run, changedFiles: run.changedFiles.filter(stays), conflicts: run.conflicts.filter(stays) } : run;
}
