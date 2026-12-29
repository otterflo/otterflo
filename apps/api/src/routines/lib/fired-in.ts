// Where a routine was when it fired (contracts/routines.md, "Limits and firings"). One can move to
// another team folder, and what fired it before that belongs to the folder it left: whoever can't open
// that one sees when it fired and how that went, and nothing of what fired it. Framework-free.
import { folderKey } from '../../sharing/lib/hidden-parts.js';
import { teamFolderOf } from '../../sharing/lib/step-places.js';
import type { FiringDto } from '../dto/routines.dto.js';
import type { RoutineFiring } from '../entities/routine-firing.entity.js';
import type { FiringChange, FiringKind } from './routine-types.js';
import { TRIGGER_WORDS } from './trigger-text.js';
import { CHAT_BUSY } from './waiting-starts.js';

/** A move, from the routine's record: when, and the team folder it left. */
export interface Move {
  at: Date;
  from: string;
}

/**
 * The team folder a change was in, by the share root kept with it. One from before that was kept goes
 * by the folder its path starts with: null when none has that name now.
 */
export function folderOfChange(teams: ReadonlyArray<{ id: string; name: string; rootId: string }>): (change: Pick<FiringChange, 'path' | 'rootId'>) => string | null {
  const byRoot = new Map(teams.map((team) => [team.rootId, team.id]));
  const byName = new Map(teams.map((team) => [folderKey(team.name), team.id]));
  // A share root no team has any more stays itself: nobody opens that folder.
  return ({ path, rootId }) => (rootId ? (byRoot.get(rootId) ?? rootId) : (byName.get(folderKey(teamFolderOf(path) ?? '')) ?? null));
}

/** Somebody's pull request that fired a routine, and what a kept routine made: the parts of a firing that name a folder by a task or by itself. */
type Tells = Pick<FiringDto, 'github' | 'results'>;

/**
 * The team folders a firing belongs to: the one its routine was in (which its next move left, or the
 * one it is in now), and those it tells of: its changes', its pull request's task's (`teamOfTask`), and
 * that of what a kept routine made. The last three are all there is to go by for a move from before
 * moves were on record. Null for one that is gone. `moves` come oldest first. A lane's result is left
 * out: its folder is in the routine itself.
 */
export function firedIn(
  firing: Pick<RoutineFiring, 'createdAt' | 'changes'>,
  tells: Tells,
  now: string,
  moves: readonly Move[],
  folderOf: ReturnType<typeof folderOfChange>,
  teamOfTask: ReadonlyMap<string, string>,
): Array<string | null> {
  const then = moves.find((move) => move.at >= firing.createdAt)?.from ?? now;
  const github = tells.github as { taskId: string } | null;
  return [
    ...new Set([
      then,
      ...(firing.changes ?? []).map(folderOf),
      ...(github ? [teamOfTask.get(github.taskId) ?? null] : []),
      ...(tells.results ?? []).flatMap(({ lane, folder }) => (folder && !lane ? [folder.teamId] : [])),
    ]),
  ];
}

/** What fired these is in the folder, and their summary says what: a slot, a webhook and who asked aren't. */
export const OF_THE_FOLDER: ReadonlySet<FiringKind> = new Set(['event', 'github', 'plugin']);

/**
 * A firing for someone who can't open a folder it belongs to: when it fired and how that went, nothing of what
 * fired it, and no name of the folder. A result in such a folder names neither it nor its task.
 */
export function withoutCause(firing: FiringDto, opens: (teamId: string) => boolean): FiringDto {
  return {
    ...firing,
    summary: OF_THE_FOLDER.has(firing.trigger.kind) ? TRIGGER_WORDS[firing.trigger.kind] : firing.summary,
    // Why it didn't start can name the folder; that its chat was busy doesn't.
    error: firing.error === CHAT_BUSY ? firing.error : null,
    changes: null,
    total: null,
    // A comment's words come from the folder; a webhook's body is its owner's wherever the routine is.
    payload: OF_THE_FOLDER.has(firing.trigger.kind) ? null : firing.payload,
    github: null,
    plugin: null,
    results: firing.results && firing.results.map((result) => (result.folder?.teamId && opens(result.folder.teamId) ? result : { ...result, folder: null, taskId: null, error: null })),
  };
}
