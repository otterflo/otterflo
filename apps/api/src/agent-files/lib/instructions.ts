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
