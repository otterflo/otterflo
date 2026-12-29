import type { HomeChange } from "@/features/files/home/api";
import { isHiddenPath } from "@/features/files/home/group";
import { getNode, pathOf, type TreeState } from "@/lib/tree/tree-state";
import type { HistoryChange } from "./history-answer";

/*
 * Home's answer has the change log as it is, a line for each save; History's has lines that belong
 * together as one change. This makes the second out of the first, by the API's own rules
 * (contracts/product-api.md, "History", "One change" and "Who sees what"), so that the two pages
 * come to the same lines.
 */

const JOIN_WITHIN_MS = 30 * 60_000;

/** Whether a save goes on with the one before it, on the same file. */
const goesOn = (newer: HomeChange, older: HomeChange) =>
  newer.kind === "update" &&
  (older.kind === "update" || older.kind === "create") &&
  newer.rootId === older.rootId &&
  newer.by.userId === older.by.userId &&
  (newer.by.agent?.id ?? null) === (older.by.agent?.id ?? null) &&
  newer.by.runId === older.by.runId &&
  newer.by.device === older.by.device &&
  Math.abs(Date.parse(newer.at) - Date.parse(older.at)) <= JOIN_WITHIN_MS;

interface Lines {
  newest: HomeChange;
  oldest: HomeChange;
  /** The line before them about the same thing. Null when the list begins with them. */
  before: HomeChange | null;
}

/** The log's lines as changes, the newest first, without what isn't in the reader's files anymore for another reason than being deleted. */
export function fromLog(events: readonly HomeChange[], tree: TreeState): HistoryChange[] {
  const last = new Map<string, HomeChange>();
  const open = new Map<string, Lines>();
  const changes: Lines[] = [];
  for (const line of [...events].sort((a, b) => b.seq - a.seq)) {
    if (!last.has(line.nodeId)) last.set(line.nodeId, line);
    const above = open.get(line.nodeId);
    if (above && goesOn(above.oldest, line)) {
      above.oldest = line;
      continue;
    }
    if (above) above.before = line;
    const change = { newest: line, oldest: line, before: null };
    open.set(line.nodeId, change);
    changes.push(change);
  }
  return changes.flatMap((change) => told(change, last.get(change.newest.nodeId)!, tree) ?? []);
}

/** `last` is the newest line about the same thing. */
function told({ newest, oldest, before }: Lines, last: HomeChange, tree: TreeState): HistoryChange | null {
  const nodeOf = (id: string | null) => {
    const node = id === null ? undefined : getNode(tree, id);
    const path = node ? (pathOf(tree, node.id) ?? node.path) : "";
    return node && !isHiddenPath(path) ? { ...node, path } : null;
  };
  const node = nodeOf(newest.nodeId);
  const deletedFrom = !node && !getNode(tree, newest.nodeId) && last.kind === "delete" && !isHiddenPath(last.path) ? nodeOf(last.parentId) : null;
  const there = node ?? deletedFrom;
  if (isHiddenPath(newest.path) || !there) return null;
  const folder = nodeOf(newest.parentId);
  if (newest.kind === "move" && !folder) return null;

  const isPlaced = newest.kind === "rename" || newest.kind === "move";
  const cameFrom = newest.fromRootId === null || getNode(tree, newest.fromRootId) !== undefined;
  const oldFolder = isPlaced && before && cameFrom && !isHiddenPath(before.path) ? nodeOf(before.parentId) : null;
  const name = folder ? newest.name : (node ?? last).name;
  return {
    id: String(newest.seq),
    firstId: String(oldest.seq),
    nodeId: newest.nodeId,
    rootId: (folder ?? there).rootId,
    parentId: folder?.id ?? null,
    nodeKind: newest.nodeKind,
    name,
    path: folder ? `${folder.path}/${name}` : node ? node.path : `${there.path}/${name}`,
    mediaType: newest.mediaType,
    kind: oldest.kind === "create" ? "create" : newest.kind,
    ...versionsOf(newest, oldest, before),
    before: oldFolder ? { name: before!.name, path: `${oldFolder.path}/${before!.name}`, parentId: oldFolder.id } : null,
    gone: !node,
    by: newest.by,
    startedAt: Date.parse(oldest.at) <= Date.parse(newest.at) ? oldest.at : newest.at,
    at: newest.at,
  };
}

/** The versions before and after. A restore with no line before it has none before: it may have come back, or gone back. */
function versionsOf(newest: HomeChange, oldest: HomeChange, before: HomeChange | null): Pick<HistoryChange, "fromVersion" | "version"> {
  const { version } = newest;
  const isSaved = newest.nodeKind === "file" && (newest.kind === "create" || newest.kind === "update" || newest.kind === "restore");
  if (!isSaved || version === null) return { fromVersion: null, version: null };
  if (newest.kind === "restore") return { fromVersion: before === null ? null : before.kind === "delete" ? version : version - 1, version };
  return { fromVersion: oldest.kind === "create" || oldest.version === null || oldest.version < 2 ? null : oldest.version - 1, version };
}
