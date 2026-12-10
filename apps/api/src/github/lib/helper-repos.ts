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

/** At most this many files are named in a refusal, as the git proxy names them. */
const MAX_NAMED = 5;

/**
 * The files of a helper's push, as the git proxy checked them against its scope and sends them
 * with the card (`pushedFiles`, `pushedFileCount`): every file the push's own commits change, a
 * merge commit's with what it changes itself (where it differs from git's own merge of its
 * parents), never the branch's diff, which a merge or rebase of its base fills with others' files.
 * The proxy refuses a push it can't list so, a merge of more than two branches included, before it
 * asks.
 */
export interface PushedFiles {
  files?: readonly string[] | null;
  /** How many there are in all; more than `files` lists: they can't all be checked. */
  count?: number | null;
}

/**
 * Why a helper's push is refused before anyone is asked, or null when it may go (contracts/github.md,
 * "Agents a run starts"), worded as the git proxy words its own refusal: a file outside its repo
 * scope, or no list of its files, or fewer listed than it changes, which can't be checked.
 */
export function pushScopeRefusal(repo: { repo: string; writePaths?: readonly string[] | null }, pushed: PushedFiles): string | null {
  const paths = repo.writePaths;
  if (!paths) return null;
  const may = `it may change only ${paths.length ? paths.join(', ') : 'nothing in this repo'}`;
  const files = pushed.files;
  if (!Array.isArray(files)) return `the files it changes weren't sent with it, so it can't be checked against this helper's scope (${may}). Say what else needs changing in your summary`;
  const outside = [...new Set(filesOutside(files, paths))].sort();
  if (outside.length) {
    const more = outside.length > MAX_NAMED ? ` and ${outside.length - MAX_NAMED} more` : '';
    return `it changes files outside this helper's scope: ${outside.slice(0, MAX_NAMED).join(', ')}${more} (${may}). Say what else needs changing in your summary`;
  }
  const count = typeof pushed.count === 'number' && Number.isFinite(pushed.count) ? pushed.count : files.length;
  if (count > files.length) return `it changes ${count} files, more than Otterflo can check against this helper's scope in one push. Push fewer changes at a time`;
  return null;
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
 * The lead's pull request's lines about the subagents it combined: "Subagents Claude Code started
 * for this task:", then one line each, with "(failed)" or "(stopped)" after one that didn't finish.
 * Null when there are none. Read by people on GitHub, so it says "subagents".
 */
export function combinedLines(leadAgent: string, helpers: readonly CombinedHelper[]): string | null {
  if (!helpers.length) return null;
  const end = (state: string) => (state === 'finished' ? '' : state === 'failed' ? ' (failed)' : ' (stopped)');
  return [
    `Subagents ${leadAgent} started for this task:`,
    ...helpers.map((helper) => `- ${helper.taskId} ${oneLine(helper.title)}: ${helper.agent} on ${helper.branch}${end(helper.state)}`),
  ].join('\n');
}

function oneLine(text: string): string {
  return text.replace(/\s+/g, ' ').trim().slice(0, 200);
}
