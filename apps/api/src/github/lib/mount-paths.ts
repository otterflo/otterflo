// Where a repo can be mounted, and what is inside a repo folder (contracts/github.md, "Repo
// mounts"). Paths are workspace paths (`/Engineering/Projects/acme/app`); names compare without
// case, as storage's do. Framework-free.
import { GITHUB_LIMITS } from './github-types.js';
import { nameKey } from './repo-scope.js';

/** Why a mount path can't be used, in words for a person. */
export class MountPathError extends Error {}

/** Names that can't be in a mount's path: a team's tasks folder, and git's own folder. */
const RESERVED = new Set(['tasks', '.git']);

export interface MountPath {
  teamName: string;
  /** The path below the team folder: `projects/acme/app`. */
  subpath: string;
  /** `/Engineering/Projects/acme/app`, as given (tidied). */
  path: string;
}

/** Splits and checks a mount's workspace path: inside a team folder, at least one name below it. */
export function parseMountPath(input: string): MountPath {
  if (typeof input !== 'string' || input.includes('\0')) throw new MountPathError('Give the path as text, such as /Engineering/Projects/app.');
  const names = input.trim().split('/').filter(Boolean);
  if (names.length < 2) {
    throw new MountPathError('Mount a repo inside a team folder, such as /Engineering/app: it needs at least one folder name below the team folder.');
  }
  if (names.length - 1 > GITHUB_LIMITS.subpathNames) {
    throw new MountPathError(`A repo is mounted at most ${GITHUB_LIMITS.subpathNames} folders below its team folder.`);
  }
  for (const name of names) {
    if (name === '.' || name === '..') throw new MountPathError(`Paths can't contain "${name}".`);
    if (Buffer.byteLength(name, 'utf8') > GITHUB_LIMITS.nameBytes) throw new MountPathError(`"${name.slice(0, 40)}…" is longer than a folder name may be.`);
    if (/[\u0000-\u001f]/.test(name)) throw new MountPathError('Folder names can\'t contain control characters.');
  }
  const reserved = names.slice(1).find((name) => RESERVED.has(name.toLowerCase()));
  if (reserved) throw new MountPathError(`A repo can't be mounted in or as a folder named "${reserved}".`);
  return { teamName: names[0]!, subpath: names.slice(1).join('/'), path: `/${names.join('/')}` };
}

/** Whether `path` is `folder` or inside it, comparing names without case. */
export function isAtOrInside(path: string, folder: string): boolean {
  const p = path.toLowerCase().replace(/\/+$/, '');
  const f = folder.toLowerCase().replace(/\/+$/, '');
  if (f === '' || f === '/') return true;
  return p === f || p.startsWith(`${f}/`);
}

/** Whether one path is the other or inside it: two repos there would nest. */
export function nests(a: string, b: string): boolean {
  return isAtOrInside(a, b) || isAtOrInside(b, a);
}

/** The mount whose folder holds `path` (or is it), if any. */
export function mountHolding<T extends { path: string }>(path: string, mounts: readonly T[]): T | null {
  return mounts.find((mount) => isAtOrInside(path, mount.path)) ?? null;
}

/**
 * `path` relative to `folder`: `projects/acme/app`, or `""` when they are the same; null when `path`
 * isn't at or inside it. Names compare as the workspace compares them (`nameKey`, the shared scope
 * rule's), and the path is cut at whole names, never at the folder's length: some names change
 * length with their case or their form (a dotted capital I, a composed accent).
 */
export function relativeTo(path: string, folder: string): string | null {
  const names = path.split('/').filter(Boolean);
  const within = folder.split('/').filter(Boolean);
  if (within.length > names.length) return null;
  if (!within.every((name, index) => name === names[index] || nameKey(name) === nameKey(names[index]!))) return null;
  return names.slice(within.length).join('/');
}

/** `owner/name` as GitHub allows them. */
export function isRepoName(repo: string): boolean {
  const match = /^([A-Za-z0-9](?:[A-Za-z0-9-]{0,38}))\/([A-Za-z0-9._-]{1,100})$/.exec(repo);
  return !!match && match[2] !== '.' && match[2] !== '..' && !match[2]!.toLowerCase().endsWith('.git');
}
