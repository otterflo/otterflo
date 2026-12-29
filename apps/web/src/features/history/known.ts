import { joinPages, type HistoryAnswer, type HistoryChange } from "@/features/changes/history-answer";
import { getNode, pathOf, type TreeState } from "@/lib/tree/tree-state";
import type { HistoryFilter } from "./address";

/*
 * What History knows: one answer, put together from the pages that were read. The newest are read again
 * whenever something changed, and older ones come at the end as the person scrolls. Plain functions.
 */

const timeOf = (iso: string) => Date.parse(iso) || 0;
const timesOf = ({ changes, repoChanges, routineChanges }: HistoryAnswer) => [...changes, ...repoChanges, ...routineChanges].map(({ at }) => timeOf(at));

/** Pages leave nothing out down to their oldest change, and the last one down to the beginning. */
const readDownTo = (answer: HistoryAnswer) => (answer.nextCursor === null ? -Infinity : timesOf(answer).reduce((oldest, at) => Math.min(oldest, at), Infinity));
const newestOf = (answer: HistoryAnswer) => timesOf(answer).reduce((newest, at) => Math.max(newest, at), -Infinity);

/** Whether nothing can be missing between what was read again and what was known. */
export const meets = (newest: HistoryAnswer, known: HistoryAnswer) => readDownTo(newest) <= newestOf(known);

/**
 * What is known, with the newest read again: what grew has grown, and what isn't told anymore is gone. When
 * so much happened that the two don't meet, only what was read again counts: the rest is read as before.
 */
export function withNewest(known: HistoryAnswer, newest: HistoryAnswer): HistoryAnswer {
  if (newest.nextCursor === null || !meets(newest, known)) return newest;
  const from = readDownTo(newest);
  const stays = <T extends { at: string }>(items: readonly T[], again: readonly T[], keyOf: (item: T) => string): T[] => {
    const found = new Set(again.map(keyOf));
    return items.filter((item) => timeOf(item.at) <= from || found.has(keyOf(item)));
  };
  return joinPages([
    newest,
    {
      ...known,
      changes: stays(known.changes, newest.changes, ({ firstId }) => firstId),
      repoChanges: stays(known.repoChanges, newest.repoChanges, ({ id }) => id),
      routineChanges: stays(known.routineChanges, newest.routineChanges, ({ id }) => id),
    },
  ]);
}

/** What is known, with the page before it. */
export const withOlder = (known: HistoryAnswer, page: HistoryAnswer): HistoryAnswer => ({ ...joinPages([page, known]), since: known.since, nextCursor: page.nextCursor });

const isAgents = (by: { userId: string } | null, agent: unknown) => agent !== null || by === null || by.userId.startsWith("otterflo");

/**
 * As much of a filter's answer as another one already has, to show until it is there. `rootId` is the
 * folder's own, or null for all of them.
 */
export function narrowed({ changes, repoChanges, routineChanges, ...rest }: HistoryAnswer, { who, team }: HistoryFilter, rootId: string | null): HistoryAnswer {
  const isAsked = (agents: boolean) => who === "everyone" || agents === (who === "agents");
  const isThere = (teamId: string) => team === null || teamId === team;
  return {
    ...rest,
    changes: changes.filter((change) => isAsked(isAgents(change.by, change.by.agent)) && (team === null || change.rootId === rootId)),
    repoChanges: repoChanges.filter(({ teamId }) => isAsked(true) && isThere(teamId)),
    routineChanges: routineChanges.filter(({ by, agent, teamId }) => isAsked(isAgents(by, agent)) && isThere(teamId)),
  };
}

/**
 * What of it the person may be told now, by the rules the server has for it (apps/api/src/history/lib/told.ts):
 * a page read an hour ago can name what has moved into somebody's Private since. A thing that is there is
 * told, one that was deleted only while its folder is there, and anything else not at all.
 */
export function asSeenNow(answer: HistoryAnswer, tree: TreeState, rootOfTeam: ReadonlyMap<string, string>): HistoryAnswer {
  const isThere = (nodeId: string | null) => nodeId !== null && getNode(tree, nodeId) !== undefined;
  // The newest change of each thing says whether it was deleted.
  const deleted = new Set<string>();
  const known = new Set<string>();
  for (const { nodeId, kind } of answer.changes) {
    if (!known.has(nodeId) && kind === "delete") deleted.add(nodeId);
    known.add(nodeId);
  }

  const changes = answer.changes.flatMap((change): HistoryChange[] => {
    const node = getNode(tree, change.nodeId);
    const hasFolder = isThere(change.parentId);
    const before = change.before && isThere(change.before.parentId) ? change.before : null;
    if (!node) {
      const isGone = (change.gone || deleted.has(change.nodeId)) && isThere(change.rootId) && (hasFolder || change.parentId === null);
      return isGone ? [{ ...change, before, gone: true }] : [];
    }
    if (hasFolder || change.parentId === null) return [change.gone || before !== change.before ? { ...change, before, gone: false } : change];
    // Where it was then is out of sight now, so it is told as it is. And that it went there isn't told.
    return change.kind === "move" ? [] : [{ ...change, rootId: node.rootId, name: node.name, path: pathOf(tree, node.id) ?? node.path, parentId: null, before, gone: false }];
  });
  return {
    ...answer,
    changes,
    repoChanges: answer.repoChanges.filter(({ nodeId }) => nodeId === null || isThere(nodeId)),
    routineChanges: answer.routineChanges.filter(({ teamId }) => {
      const rootId = rootOfTeam.get(teamId);
      return rootId === undefined || isThere(rootId);
    }),
  };
}
