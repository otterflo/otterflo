import { errorMessage } from "./api";
import type { Project } from "./types";

/** A task that is made together with its project. `assignee` is `user:<id>`. */
export interface FirstTask {
  title: string;
  assignee: string | null;
}

export interface AddedTasks {
  added: number;
  failed: { task: FirstTask; error: unknown }[];
}

/**
 * Adds a new project's first tasks one after another, so they get their numbers in the order they were
 * written. One that can't be added doesn't stop the ones after it.
 */
export async function addFirstTasks(tasks: readonly FirstTask[], add: (task: FirstTask) => Promise<unknown>): Promise<AddedTasks> {
  const result: AddedTasks = { added: 0, failed: [] };
  for (const task of tasks) {
    try {
      await add(task);
      result.added += 1;
    } catch (error) {
      result.failed.push({ task, error });
    }
  }
  return result;
}

const NAMED = 3;

/** "“Write the post”, “Call Kestrel” and 2 more". */
function namesOf(tasks: readonly FirstTask[]): string {
  const names = tasks.slice(0, tasks.length > NAMED ? NAMED - 1 : NAMED).map(({ title }) => `“${title}”`);
  const more = tasks.length - names.length;
  if (more > 0) return `${names.join(", ")} and ${more} more`;
  return names.length > 1 ? `${names.slice(0, -1).join(", ")} and ${names.at(-1)}` : (names[0] ?? "");
}

/**
 * What is said once a project is there. The project was made either way, so it never says that it wasn't:
 * it names the tasks that are missing, and why the first of them is.
 */
export function createdText(project: Pick<Project, "name" | "path">, { added, failed }: AddedTasks): { title: string; description: string } {
  if (failed.length === 0) return { title: `Created ${project.name}`, description: `The folder ${project.path} is ready.` };
  const all = added === 0;
  const one = failed.length === 1;
  const what = all ? (one ? "its task" : "its tasks") : `${failed.length} of its ${added + failed.length} tasks`;
  return {
    title: `${project.name} is there, but not ${what}`,
    description: `Couldn't add ${namesOf(failed.map(({ task }) => task))}. ${errorMessage(failed[0]!.error)}`,
  };
}

/** What is said after another try with the ones that were missing. */
export function addedText(project: Pick<Project, "name">, result: AddedTasks): { title: string; description?: string } {
  if (result.failed.length > 0) return { title: "That didn't work either", description: `Couldn't add ${namesOf(result.failed.map(({ task }) => task))}. ${errorMessage(result.failed[0]!.error)}` };
  return { title: result.added === 1 ? `Added the task to ${project.name}` : `Added ${result.added} tasks to ${project.name}` };
}
