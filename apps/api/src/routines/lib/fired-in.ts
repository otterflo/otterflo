// What fired a routine stays in the folder it was in (contracts/routines.md, "Limits and firings"). A routine can
// move to another team folder, where people see it who can't open the one it left. Framework-free.
import { folderKey } from '../../sharing/lib/hidden-parts.js';
import { teamFolderOf } from '../../sharing/lib/step-places.js';
import type { FiringDto } from '../dto/routines.dto.js';
import type { FiringChange, FiringKind } from './routine-types.js';
import { TRIGGER_WORDS } from './trigger-text.js';

/** The team folder a change was in, by the folder its path starts with: null when none has that name now. */
export function folderOfChange(teams: ReadonlyArray<{ id: string; name: string }>): (change: Pick<FiringChange, 'path'>) => string | null {
  const byName = new Map(teams.map((team) => [folderKey(team.name), team.id]));
  return ({ path }) => byName.get(folderKey(teamFolderOf(path) ?? '')) ?? null;
}

/**
 * The team folders a firing tells of: its changes', its pull request's task's (`teamOfTask`), and that of what a
 * kept routine made. Null for one that is gone. A lane's result is left out: its folder is in the routine itself.
 */
export function firedIn(firing: FiringDto, folderOf: ReturnType<typeof folderOfChange>, teamOfTask: ReadonlyMap<string, string>): Array<string | null> {
  const github = firing.github as { taskId: string } | null;
  return [
    ...((firing.changes ?? []) as FiringChange[]).map(folderOf),
    ...(github ? [teamOfTask.get(github.taskId) ?? null] : []),
    ...(firing.results ?? []).flatMap(({ lane, folder }) => (folder && !lane ? [folder.teamId] : [])),
  ];
}

/** What fired these was in the folder, and their summary says what: a slot, a webhook and who asked aren't. */
const OF_A_FOLDER: ReadonlySet<FiringKind> = new Set(['event', 'github', 'plugin']);

/**
 * A firing for someone who can't open the folder it was in: when it fired and how that went, and nothing of what
 * fired it. A result in such a folder names neither it nor its task.
 */
export function withoutCause(firing: FiringDto, opens: (teamId: string) => boolean): FiringDto {
  return {
    ...firing,
    summary: OF_A_FOLDER.has(firing.trigger.kind) ? TRIGGER_WORDS[firing.trigger.kind] : firing.summary,
    // Why it didn't start can name the folder.
    error: null,
    changes: null,
    total: null,
    // A comment's words come from the folder; a webhook's body is its owner's wherever the routine is.
    payload: OF_A_FOLDER.has(firing.trigger.kind) ? null : firing.payload,
    github: null,
    plugin: null,
    results: firing.results && firing.results.map((result) => (result.folder?.teamId && opens(result.folder.teamId) ? result : { ...result, folder: null, taskId: null, error: null })),
  };
}
