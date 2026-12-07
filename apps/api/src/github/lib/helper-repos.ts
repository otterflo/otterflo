// The agents a run starts, in its repos (contracts/github.md, "Agents a run starts"): a helper's
// repo scope, the check of a push against it, and the lines of its lead's pull request. Screens
// say "agents"; what goes back to the agent itself says "helper", as its tools do. Which files are
// inside a scope follows the rule the runner's git proxies keep too (repo-scope.ts). Framework-free.
import { outsideScope, repoScope } from './repo-scope.js';

/**
 * A helper's repo scope in the repo mounted at `repoPath`: its `write` paths inside the repo,
 * relative to the repo's root (`["src/pricing"]`), or null when one of them is the repo's folder
 * or holds it (the whole repo, as its default scope, its task's folder, does). `[]`: its scope
 * holds nothing in the repo, so it changes nothing there.
 */
export function repoWritePaths(write: readonly string[], repoPath: string): string[] | null {
  return repoScope(write, repoPath);
}

/** The files of a push outside a helper's repo scope, in their order. Names compare as the workspace compares them. */
export function filesOutside(files: readonly string[], writePaths: readonly string[]): string[] {
  return outsideScope(files, writePaths);
}

const MAX_NAMED = 10;

/**
 * Why a helper's push is refused before anything leaves, or null when it may go: a file outside
 * its repo scope, or more files than the push lists (the git proxy lists 50 and counts the rest,
 * which can't be checked). `push` is the git proxy's card input: `{ repo, files, fileCount }`.
 */
export function pushScopeRefusal(repo: { repo: string; writePaths?: readonly string[] | null }, push: Record<string, unknown>): string | null {
  const paths = repo.writePaths;
  if (!paths) return null;
  const files = Array.isArray(push.files) ? push.files.filter((file): file is string => typeof file === 'string') : [];
  const count = typeof push.fileCount === 'number' && Number.isFinite(push.fileCount) ? push.fileCount : files.length;
  const outside = filesOutside(files, paths);
  if (!outside.length && count <= files.length) return null;
  const may = paths.length ? `may change only ${paths.join(', ')} in ${repo.repo}` : `may change nothing in ${repo.repo}`;
  const named = outside.slice(0, MAX_NAMED).join(', ');
  const more = outside.length > MAX_NAMED ? ` and ${outside.length - MAX_NAMED} more` : '';
  const which = outside.length
    ? `Not pushed: ${named}${more}.`
    : `Not pushed: it changes ${count} files, more than Otterflo can check in one push. Push fewer changes at a time.`;
  return `This helper ${may}. ${which} Say what else needs changing in your summary.`;
}

/** An agent a task's runs started that combined on the task's branch, as its pull request lists it. */
export interface CombinedHelper {
  taskId: string;
  title: string;
  agent: string;
  /** Its helper state: `finished`, `failed`, `stopped`, or one still going when its lead ended. */
  state: string;
  /** Its branch in the pull request's repo. */
  branch: string;
}

/**
 * The lead's pull request's lines about the agents it combined: "Agents Claude Code started for
 * this task:", then one line each, with "(failed)" or "(stopped)" after one that didn't finish.
 * Null when there are none. Read by people on GitHub, so it says "agents".
 */
export function combinedLines(leadAgent: string, helpers: readonly CombinedHelper[]): string | null {
  if (!helpers.length) return null;
  const end = (state: string) => (state === 'finished' ? '' : state === 'failed' ? ' (failed)' : ' (stopped)');
  return [
    `Agents ${leadAgent} started for this task:`,
    ...helpers.map((helper) => `- ${helper.taskId} ${oneLine(helper.title)}: ${helper.agent} on ${helper.branch}${end(helper.state)}`),
  ].join('\n');
}

function oneLine(text: string): string {
  return text.replace(/\s+/g, ' ').trim().slice(0, 200);
}
