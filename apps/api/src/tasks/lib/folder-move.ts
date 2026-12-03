// What names a path inside a folder that moved (P → Q), rewritten to name it where it is now.
// Folder names compare as the storage service compares them (NFC, any case), at whole names
// only: /Marketing/Spring is not inside /Marketing/Spr. What follows P keeps its own spelling.
// Framework-free.
import { segmentsOf } from './task-paths.js';

/** A folder name as the storage service compares it. */
const nameKey = (name: string) => name.normalize('NFC').toLowerCase();

/** The rest of `segments` after `from`'s, or null when they don't start with `from`'s names. */
function restAfter(segments: string[], from: string[]): string[] | null {
  if (!from.length || segments.length < from.length) return null;
  for (let i = 0; i < from.length; i++) if (nameKey(segments[i]!) !== nameKey(from[i]!)) return null;
  return segments.slice(from.length);
}

/** A workspace path at or inside `from`, moved to `to`; null when it isn't at or inside `from`. */
export function movedPath(path: string, from: string, to: string): string | null {
  const rest = restAfter(segmentsOf(path), segmentsOf(from));
  return rest === null ? null : `/${[...segmentsOf(to), ...rest].join('/')}`;
}

/**
 * A path below a team folder (`Spring launch/notes`, no leading slash) at or inside `from` (also
 * below the team folder), moved to `to`; null when it isn't. `""`, the team folder itself, never
 * moves.
 */
export function movedSubpath(subpath: string, from: string, to: string): string | null {
  const rest = restAfter(segmentsOf(subpath), segmentsOf(from));
  return rest === null ? null : [...segmentsOf(to), ...rest].join('/');
}

/** `path` below `folder` (`Spring launch` for /Marketing/Spring launch below /Marketing), or null when it isn't strictly inside. */
export function pathBelow(path: string, folder: string): string | null {
  const rest = restAfter(segmentsOf(path), segmentsOf(folder));
  return rest?.length ? rest.join('/') : null;
}

/** What makes a name a pattern in a routine's glob (routines/lib/glob.ts): a comma only means something in braces. */
const GLOB_CHARS = /[*?{}]/;

/**
 * A routine's path glob (relative to its folder) whose first names are exactly `from` (relative to
 * the same folder), moved to `to`. Null when it doesn't start with `from`'s names spelled out: a
 * glob that starts with a pattern (`**`, `Spring*`) names no folder, and matches what it did.
 */
export function movedGlob(glob: string, from: string, to: string): string | null {
  const segments = glob.split('/');
  const fromSegments = segmentsOf(from);
  if (segments.slice(0, fromSegments.length).some((segment) => GLOB_CHARS.test(segment))) return null;
  const rest = restAfter(segments, fromSegments);
  return rest === null ? null : [...segmentsOf(to), ...rest].join('/');
}
