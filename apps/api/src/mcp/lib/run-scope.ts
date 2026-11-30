// What a task run's agent reaches through the MCP server: the team of the task it works on, for
// files (a storage token for that team's folder only) and for tasks alike. A chat run reaches
// what its person does. Framework-free.
import type { TaskTools } from '../../tasks/services/task-tools.js';
import { ToolError } from './paths.js';

/** The team a task run works in. */
export interface RunTeam {
  id: string;
  name: string;
  key: string;
  /** Its folder (share root). */
  rootId: string;
}

/** The task tools the MCP server offers: TaskTools, or a narrower view of it. */
export type TaskToolset = Pick<TaskTools, 'list' | 'get' | 'create' | 'update' | 'next'>;

/** Whether a team name, key or id given to a tool names `team`, the way TaskTools reads them. */
function names(team: RunTeam, given: string): boolean {
  const wanted = given.trim().replace(/^\/+|\/+$/g, '').toLowerCase();
  return wanted === team.name.toLowerCase() || wanted === team.key.toLowerCase() || given.trim() === team.id;
}

/**
 * The task tools, kept to one team. `team` resolves to the run's team, or null for a run that
 * isn't kept to one (the tools then work as they are). `rootOf` is the folder of the file that
 * owns a task ID now, or null when there is none.
 */
export function teamScopedTasks(
  tools: TaskToolset,
  team: () => Promise<RunTeam | null>,
  rootOf: (taskId: string) => Promise<string | null>,
): TaskToolset {
  /** The run's team, after checking a team the agent named is that one. */
  const only = async (given: string | undefined): Promise<RunTeam | null> => {
    const scope = await team();
    if (scope && given !== undefined && !names(scope, given)) {
      throw new ToolError(`This run works in the ${scope.name} team only. Leave out team, or use ${scope.name}.`);
    }
    return scope;
  };
  /** Refuses a task outside the run's team, as if it didn't exist. */
  const inTeam = async (id: string): Promise<void> => {
    const scope = await team();
    if (scope && (await rootOf(id)) !== scope.rootId) {
      throw new ToolError(`No task ${id} in ${scope.name}, the team this run works in. Use list_tasks to find its tasks.`);
    }
  };
  return {
    list: async (input) => {
      const scope = await only(input.team);
      return tools.list(scope ? { ...input, team: scope.id } : input);
    },
    next: async (input) => {
      const scope = await only(input.team);
      return tools.next(scope ? { ...input, team: scope.id } : input);
    },
    create: async (input) => {
      const scope = await only(input.team);
      return tools.create(scope ? { ...input, team: scope.id } : input);
    },
    get: async (input) => {
      await inTeam(input.id);
      return tools.get(input);
    },
    update: async (input) => {
      await inTeam(input.id);
      return tools.update(input);
    },
  };
}

/** Calls `load` once, on first use, and shares the answer (or the error). */
export function once<T>(load: () => Promise<T>): () => Promise<T> {
  let value: Promise<T> | null = null;
  return () => (value ??= load());
}
