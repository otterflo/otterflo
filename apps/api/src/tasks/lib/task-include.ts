// What a client may ask the task list for besides its usual answer (contracts/tasks-api.md, "More
// on request"). Without `include` a task has none of it. Framework-free.
import { invalid } from '../../common/lib/errors.js';

export const TASK_INCLUDES = ['designs'] as const;
export type TaskInclude = (typeof TASK_INCLUDES)[number];

/** `?include=designs`: names with commas between them. 400 for one the list doesn't have. */
export function parseTaskInclude(value: string | undefined): ReadonlySet<TaskInclude> {
  const names = (value ?? '').split(',').flatMap((name) => name.trim() || []);
  return new Set(
    names.map((name) => {
      const known = TASK_INCLUDES.find((each) => each === name);
      if (!known) throw invalid(`include takes ${TASK_INCLUDES.map((each) => `"${each}"`).join(', ')}.`);
      return known;
    }),
  );
}
