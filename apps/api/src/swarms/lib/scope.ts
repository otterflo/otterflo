// A helper's scope: the paths it may change (contracts/agent-swarms.md, "Files, scopes and
// conflicts"). Workspace paths, compared at whole names as the storage service compares names
// (common/lib/name-key.ts): regardless of case and of composed or decomposed accents, as a repo
// scope compares a push's files (github/lib/repo-scope.ts). Framework-free.
import { nameKey } from '../../common/lib/name-key.js';
import { type HelperScope, MAX_SCOPE_PATHS } from './swarm-types.js';

/** A scope's problem, with the contract's code and a message an agent can act on. */
export interface ScopeProblem {
  code: 'scope_outside' | 'scope_overlap' | 'invalid';
  message: string;
  /** The path at fault. */
  path: string;
  /** For `scope_overlap`: the helper whose scope it overlaps. */
  helper?: string;
}

/**
 * A workspace path in its plain form: one leading slash, no empty, `.` or `..` names, no trailing
 * slash. Null when it isn't a workspace path.
 */
export function normalizeScopePath(path: string): string | null {
  if (typeof path !== 'string') return null;
  const trimmed = path.trim();
  if (!trimmed.startsWith('/')) return null;
  const names = trimmed.split('/').filter((name) => name !== '');
  if (!names.length) return null;
  if (names.some((name) => name === '.' || name === '..' || /[\u0000-\u001f]/.test(name))) return null;
  return `/${names.join('/')}`;
}

/** A path's key: its names' keys (nameKey compares a whole path name by name). */
const folded = (path: string) => nameKey(path);

/** Whether `path` is `folder` itself or inside it, at whole names, as the workspace compares names. */
export function isInside(path: string, folder: string): boolean {
  const p = folded(path);
  const f = folded(folder);
  return p === f || p.startsWith(f.endsWith('/') ? f : `${f}/`);
}

/** Whether two paths overlap: one is the other, or inside it. */
export function pathsOverlap(a: string, b: string): boolean {
  return isInside(a, b) || isInside(b, a);
}

/** The deeper of two overlapping paths: where they meet. */
function meeting(a: string, b: string): string {
  return isInside(a, b) ? a : b;
}

/** A helper's default scope: its whole task folder, nothing shared. */
export function defaultScope(folder: string): HelperScope {
  return { write: [folder], shared: [] };
}

/**
 * The scope a call asked for, in plain form and checked against the helper task's folder: each path
 * inside it (`scope_outside`), at most 20 of each, none twice. `write` defaults to the whole folder.
 */
export function checkScope(asked: { write?: string[]; shared?: string[] } | undefined, folder: string): { scope: HelperScope } | { problem: ScopeProblem } {
  const lists: Record<'write' | 'shared', string[]> = { write: [], shared: [] };
  for (const key of ['write', 'shared'] as const) {
    const given = asked?.[key];
    if (given === undefined) continue;
    if (!Array.isArray(given)) return { problem: { code: 'invalid', path: '', message: `scope.${key} must be a list of workspace paths.` } };
    if (given.length > MAX_SCOPE_PATHS) {
      return { problem: { code: 'invalid', path: '', message: `scope.${key} can list at most ${MAX_SCOPE_PATHS} paths.` } };
    }
    for (const raw of given) {
      const path = normalizeScopePath(raw);
      if (!path) return { problem: { code: 'invalid', path: String(raw), message: `"${String(raw)}" isn't a workspace path. Write paths like ${folder}/notes.` } };
      if (!isInside(path, folder)) {
        return {
          problem: {
            code: 'scope_outside',
            path,
            message: `${path} is outside ${folder}, the folder this helper's task works in. A helper may change only paths inside its task's folder.`,
          },
        };
      }
      if (!lists[key].some((known) => folded(known) === folded(path))) lists[key].push(path);
    }
  }
  if (!lists.write.length && asked?.write === undefined) lists.write.push(folder);
  return { scope: lists };
}

/** Whether `path` is inside one of the repo folders: there, scopes may overlap, each helper on its own branch. */
function inRepo(path: string, repoFolders: readonly string[]): boolean {
  return repoFolders.some((repo) => isInside(path, repo));
}

/**
 * Where two scopes clash, or null: a `write` path overlapping the other's `write` or `shared`. Two
 * `shared` lists never clash (several helpers change those through versions). Inside a repo folder
 * scopes may overlap: when the paths meet inside one, it isn't a clash.
 */
export function scopeClash(a: HelperScope, b: HelperScope, repoFolders: readonly string[] = []): string | null {
  const pairs: Array<[string[], string[]]> = [
    [a.write, b.write],
    [a.write, b.shared],
    [a.shared, b.write],
  ];
  for (const [left, right] of pairs) {
    for (const p of left) {
      for (const q of right) {
        if (!pathsOverlap(p, q)) continue;
        const at = meeting(p, q);
        if (!inRepo(at, repoFolders)) return at;
      }
    }
  }
  return null;
}

/**
 * The first helper still going in the same tree whose scope a new one clashes with, as a
 * `scope_overlap` problem naming it: "/Marketing/Spring launch/copy is DEV-14's until it ends."
 */
export function firstOverlap(
  scope: HelperScope,
  going: ReadonlyArray<{ helper: string; scope: HelperScope }>,
  repoFolders: readonly string[] = [],
): ScopeProblem | null {
  for (const other of going) {
    const at = scopeClash(scope, other.scope, repoFolders);
    if (at) return { code: 'scope_overlap', path: at, helper: other.helper, message: `${at} is ${other.helper}'s until it ends. Give this helper another scope.` };
  }
  return null;
}

/**
 * Whether a helper may change `path`: `write` inside one of its write paths, `shared` for one of its
 * shared files (or inside a shared folder), else null: the write is refused.
 */
export function scopeAccess(path: string, scope: HelperScope): 'write' | 'shared' | null {
  const normal = normalizeScopePath(path);
  if (!normal) return null;
  if (scope.write.some((folder) => isInside(normal, folder))) return 'write';
  if (scope.shared.some((file) => isInside(normal, file))) return 'shared';
  return null;
}

/**
 * The working helper whose `write` scope holds `path`, so the lead's own writes there answer
 * `scope_held` while it works; null when none does. Paths inside a repo folder are each one's own
 * branch, so they are never held.
 */
export function heldBy(
  path: string,
  working: ReadonlyArray<{ helper: string; scope: HelperScope }>,
  repoFolders: readonly string[] = [],
): { helper: string; path: string } | null {
  const normal = normalizeScopePath(path);
  if (!normal || inRepo(normal, repoFolders)) return null;
  for (const other of working) {
    const folder = other.scope.write.find((write) => pathsOverlap(normal, write));
    if (folder) return { helper: other.helper, path: folder };
  }
  return null;
}

/** A scope in words, for a helper's instruction: "/Engineering/web/src/pricing", or several joined. */
export function scopeWords(paths: readonly string[]): string {
  if (!paths.length) return 'nothing';
  if (paths.length === 1) return paths[0]!;
  return `${paths.slice(0, -1).join(', ')} and ${paths[paths.length - 1]}`;
}
