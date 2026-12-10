// The instruction layers a generated AGENTS.md carries (contracts/agents-anywhere.md,
// "Instructions"): the workspace's, each team's (the team folder's own AGENTS.md) and the
// person's own. The instructions module (stream 4) reads them; until it does, there are none.
// Framework-free.

/** Whose layers to read. */
export interface InstructionScope {
  workspaceId: string;
  /** The person the files are for: their own layer. */
  userId: string;
  /** The teams whose layers to read, in order (General first): the person's teams, or a task run's team. */
  teams: ReadonlyArray<{ id: string; name: string }>;
}

/** One team's instructions: its folder's top AGENTS.md. */
export interface TeamInstructions {
  teamId: string;
  name: string;
  /** `/Marketing/AGENTS.md`. */
  path: string;
  content: string;
}

export interface InstructionSet {
  /** "Instructions for every agent", or null when there are none. */
  workspace: string | null;
  /** In the scope's order; teams without instructions are left out. */
  teams: TeamInstructions[];
  /** The person's own, or null. */
  personal: string | null;
}

/** What the instructions module provides (`InstructionLayers.use`). */
export interface InstructionSource {
  read(scope: InstructionScope): Promise<InstructionSet>;
}

export const NO_INSTRUCTIONS: InstructionSet = { workspace: null, teams: [], personal: null };

/** A team as a run's reach sees it. */
export interface ReachedTeam {
  id: string;
  name: string;
  rootId: string;
  /** The run's person is in it (General: everyone). */
  member: boolean;
}

/**
 * The teams whose instructions a run gets, coding agent or built-in alike: a task run's, its
 * task's team only (the team whose folder holds the task); any other run's (a chat, a fix, a
 * routine's chat), each of its person's teams the run reaches, which in a shared chat are those
 * every reader can open, and a chat's focus's team (`focusRootId`: a team's folder, or the one
 * holding a project; contracts/agent-runs.md, "A chat's focus"), as a task run there gets it, when
 * the run reaches it. In the order given (General first). The person's own layer isn't a
 * team's: every run that acts for them gets it (contracts/agents-anywhere.md, "Personal
 * instructions in shared places").
 */
export function runInstructionTeams(
  kind: 'chat' | 'task' | 'fix',
  teams: readonly ReachedTeam[],
  reaches: (rootId: string) => boolean,
  taskRootId: string | null,
  focusRootId: string | null = null,
): Array<{ id: string; name: string }> {
  const chosen =
    kind === 'task'
      ? teams.filter((team) => taskRootId !== null && team.rootId === taskRootId).slice(0, 1)
      : teams.filter((team) => (team.member || team.rootId === focusRootId) && reaches(team.rootId));
  return chosen.map(({ id, name }) => ({ id, name }));
}
