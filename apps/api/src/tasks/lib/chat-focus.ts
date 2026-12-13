// A chat's focus (contracts/product-api.md, "A chat's focus"): a team or a project the chat works
// within, its shape and its words. Framework-free.

export const FOCUS_KINDS = ['team', 'project'] as const;
export type FocusKind = (typeof FOCUS_KINDS)[number];

/**
 * A chat's focus as its readers see it: a team (its folder) or a project (a folder with
 * project.md), by its folder's node id, with its name, its folder and its team.
 */
export interface ChatFocus {
  kind: FocusKind;
  id: string;
  name: string;
  path: string;
  teamId: string | null;
}

/** A chat run's focus: as ChatFocus, with its share root, its team's name and, for a project, its id in the project index. */
export interface RunFocus extends ChatFocus {
  rootId: string;
  teamName: string | null;
  projectIndexId: string | null;
}

/** Why a chat can't be focused on a folder: not a team folder or a project, gone, or out of the person's reach. */
export const NOT_A_FOCUS = "focusId must be a team you're in, or a project you can open: a folder with a project.md.";

/**
 * The line a chat run's instruction gets when its chat has a focus (contracts/agent-runs.md, "A
 * chat's focus"), as a task run there is told where it works.
 */
export function focusNote(focus: Pick<ChatFocus, 'kind' | 'name' | 'path'> & { teamName?: string | null }): string {
  if (focus.kind === 'team') {
    return (
      `This chat is focused on the ${focus.name} teamspace: its folder is ${focus.path}. ` +
      'Work from that folder, and keep what you make there unless your person asks otherwise.'
    );
  }
  const team = focus.teamName ? `, in the ${focus.teamName} teamspace` : '';
  return (
    `This chat is focused on the project ${focus.name}${team}: its folder is ${focus.path}, and its project.md there says what the project is. ` +
    'Read it first, work from that folder, and keep what you make for the project there unless your person asks otherwise.'
  );
}
