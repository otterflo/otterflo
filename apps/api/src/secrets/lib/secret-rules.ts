// What a secret may be called and hold, where it works and which runs get it
// (contracts/secrets.md). Framework-free.
import { isAtOrInside } from '../../github/lib/mount-paths.js';

/** The runs that may use a secret, in the order W117b lists them. */
export const SECRET_USES = ['tasks_that_change_it', 'fixing_failed_checks', 'routines', 'chats'] as const;
export type SecretUse = (typeof SECRET_USES)[number];

export const SCOPE_KINDS = ['workspace', 'folder', 'repo'] as const;
export type ScopeKind = (typeof SCOPE_KINDS)[number];

export const NAME_PATTERN = /^[A-Z][A-Z0-9_]*$/;
export const NAME_MAX = 128;
export const VALUE_MIN = 8;
export const VALUE_MAX = 16_384;
/** Folder names below a team folder in a folder scope. */
const MAX_SUBPATH_NAMES = 20;
const MAX_NAME_BYTES = 255;

/** Names the runner or the agents set themselves (contracts/secrets.md, "Names"). */
export const RESERVED_NAMES: ReadonlySet<string> = new Set([
  'PATH',
  'HOME',
  'USER',
  'SHELL',
  'PWD',
  'TERM',
  'LANG',
  'TMPDIR',
  'HOSTNAME',
  'HTTP_PROXY',
  'HTTPS_PROXY',
  'ALL_PROXY',
  'NO_PROXY',
  'NODE_OPTIONS',
]);
export const RESERVED_PREFIXES: readonly string[] = ['OTTERFLO_', 'ANTHROPIC_', 'OPENAI_', 'CLAUDE_', 'OPENCODE_', 'CODEX_', 'MCP_', 'GIT_', 'E2B_', 'LD_', 'DYLD_'];

/** Why a name can't be a secret's, in words for a person; null when it can. */
export function nameProblem(name: string): string | null {
  if (!name) return 'Give the secret a name, such as STRIPE_SECRET_KEY.';
  if (name.length > NAME_MAX) return `A secret's name is at most ${NAME_MAX} characters.`;
  if (!NAME_PATTERN.test(name)) {
    return 'Name it as an environment variable: capital letters, digits and underscores, starting with a letter, such as STRIPE_SECRET_KEY.';
  }
  if (RESERVED_NAMES.has(name)) return `${name} is set by Otterflo or the agent itself. Pick another name.`;
  const prefix = RESERVED_PREFIXES.find((start) => name.startsWith(start));
  if (prefix) return `Names starting with ${prefix} are set by Otterflo or the agents. Pick another name.`;
  return null;
}

/** A pasted value without the line breaks at its end. */
export function tidyValue(value: string): string {
  return value.replace(/(?:\r?\n)+$/, '');
}

/** Why a value can't be saved; null when it can. Checks the tidied value. */
export function valueProblem(value: string): string | null {
  if (value.includes('\0')) return "A secret's value can't contain a NUL character.";
  if (value.length < VALUE_MIN) return `A secret's value is at least ${VALUE_MIN} characters, so Otterflo can hide it in what runs send back.`;
  if (value.length > VALUE_MAX) return `A secret's value is at most ${VALUE_MAX.toLocaleString('en-US')} characters.`;
  return null;
}

/** Why a list of uses can't be saved; null when it can. */
export function usesProblem(uses: readonly string[]): string | null {
  if (!uses.length) return 'Pick at least one kind of run that may use the secret.';
  const unknown = uses.find((use) => !(SECRET_USES as readonly string[]).includes(use));
  if (unknown) return `${unknown} isn't a kind of run. Use ${SECRET_USES.join(', ')}.`;
  return null;
}

/** The uses in W117b's order, once each. */
export function orderedUses(uses: readonly string[]): SecretUse[] {
  return SECRET_USES.filter((use) => uses.includes(use));
}

export class ScopePathError extends Error {}

export interface FolderPath {
  teamName: string;
  /** Below the team folder: `projects/billing`, or `""` for the team folder itself. */
  subpath: string;
}

/** Splits a folder scope's workspace path: a team folder, then any folder names below it. */
export function parseFolderPath(input: unknown): FolderPath {
  if (typeof input !== 'string' || input.includes('\0')) throw new ScopePathError('Give the folder as a path, such as /Marketing or /Development/Projects/billing.');
  const names = input.trim().split('/').filter(Boolean);
  if (!names.length) throw new ScopePathError('Give the folder as a path, such as /Marketing or /Development/Projects/billing.');
  if (names.length - 1 > MAX_SUBPATH_NAMES) throw new ScopePathError(`A folder is at most ${MAX_SUBPATH_NAMES} folders below its team folder.`);
  for (const name of names) {
    if (name === '.' || name === '..') throw new ScopePathError(`Paths can't contain "${name}".`);
    if (Buffer.byteLength(name, 'utf8') > MAX_NAME_BYTES) throw new ScopePathError(`"${name.slice(0, 40)}…" is longer than a folder name may be.`);
    if (/[\u0000-\u001f]/.test(name)) throw new ScopePathError("Folder names can't contain control characters.");
  }
  return { teamName: names[0]!, subpath: names.slice(1).join('/') };
}

/** A team folder's path, and a folder below it: `/Development/Projects/billing`. */
export function folderPath(teamName: string, subpath: string): string {
  return subpath ? `/${teamName}/${subpath}` : `/${teamName}`;
}

/** What makes a secret's name unique: one per name and scope. Folders compare without case. */
export function scopeKey(scope: { kind: ScopeKind; teamId?: string | null; subpath?: string | null; mountId?: string | null }): string {
  if (scope.kind === 'workspace') return 'workspace';
  if (scope.kind === 'repo') return `repo:${scope.mountId}`;
  return `folder:${scope.teamId}:${(scope.subpath ?? '').toLowerCase()}`;
}

/** A secret as resolution sees it: where it works now. */
export interface ScopedSecret {
  id: string;
  name: string;
  kind: ScopeKind;
  /** The folder's or repo's path now; null for the whole workspace, and for a repo that was unmounted. */
  path: string | null;
  teamId: string | null;
  mountId: string | null;
}

/**
 * Where a run works, for scopes: its folder (a task run's, or a routine's team folder for its chat
 * runs), the repos it checks out, and for a plain chat run, the team folders its person can open.
 */
export interface RunPlaces {
  folder: string | null;
  checkouts: readonly string[];
  /** Null unless the run has no folder: then a folder or repo applies when its person can open its team. */
  reach: ReadonlySet<string> | null;
}

/** Whether a secret applies to a run where it works (contracts/secrets.md, "Scope"). */
export function applies(secret: ScopedSecret, places: RunPlaces): boolean {
  if (secret.kind === 'workspace') return true;
  // An unmounted repo reaches no run.
  if (secret.path === null) return false;
  if (places.folder !== null) {
    if (isAtOrInside(places.folder, secret.path)) return true;
    return secret.kind === 'repo' && !!secret.mountId && places.checkouts.includes(secret.mountId);
  }
  return !!places.reach && !!secret.teamId && places.reach.has(secret.teamId);
}

/** How deep a scope is: the whole workspace 0, `/Development` 1, `/Development/web` 2. */
function depth(secret: ScopedSecret): number {
  return secret.path ? secret.path.split('/').filter(Boolean).length : 0;
}

/**
 * One secret per name: the narrowest scope wins (a repo or a deeper folder before a shallower one,
 * the whole workspace last); at the same depth a repo before a folder. By name.
 */
export function narrowest<T extends ScopedSecret>(secrets: readonly T[]): T[] {
  const best = new Map<string, T>();
  for (const secret of secrets) {
    const known = best.get(secret.name);
    if (!known || depth(secret) > depth(known) || (depth(secret) === depth(known) && secret.kind === 'repo' && known.kind !== 'repo')) {
      best.set(secret.name, secret);
    }
  }
  return [...best.values()].sort((a, b) => a.name.localeCompare(b.name));
}

/** What started a run, for the kind of use it is. */
export interface RunOrigin {
  kind: 'chat' | 'task';
  routineId: string | null;
  /** The GitHub event of the routine firing that started it, such as `check.failed`. */
  firingEvent: string | null;
  /** A run started to fix a failed check ("Fix the failing check"), when the run says so. */
  fixesCheck?: boolean;
}

/** The one kind of use a run is (contracts/secrets.md, "Which runs"). */
export function runUse(origin: RunOrigin): SecretUse {
  if (origin.fixesCheck || (origin.routineId && origin.firingEvent === 'check.failed')) return 'fixing_failed_checks';
  if (origin.routineId) return 'routines';
  return origin.kind === 'chat' ? 'chats' : 'tasks_that_change_it';
}

/**
 * A helper's kind of use is its lead's, the top lead's in a tree, never more (contracts/secrets.md,
 * "Which runs"): a task lead's helpers change tasks, a chat lead's ask as in chats, a routine's are
 * the routine's. `lead` is the top lead's origin, or null for a run no run started.
 */
export function treeUse(own: RunOrigin, lead: RunOrigin | null): SecretUse {
  return runUse(lead ?? own);
}

/** Whether a secret's `uses` (and routines) cover a run of that use. */
export function covers(secret: { uses: readonly string[]; routineIds: readonly string[] | null }, use: SecretUse, routineId: string | null): boolean {
  if (!secret.uses.includes(use)) return false;
  if (use !== 'routines' || secret.routineIds === null) return true;
  return !!routineId && secret.routineIds.includes(routineId);
}
