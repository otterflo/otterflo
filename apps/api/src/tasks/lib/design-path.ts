// A task's `design` key: the workspace path of a design's folder (contracts/design.md, "Design
// requests"; contracts/tasks-api.md). Since 2026-12-03 a design is any folder holding design.json
// ("Marked by design.json"), so the path itself can't tell: it is read as a folder's path, and an
// older design's path ending in `.design` reads the same. Framework-free.

const MAX_PATH = 4096;
const CONTROL = /[\u0000-\u001f\u007f]/;

/**
 * The path in canonical form ("/Marketing/Projects/Spring launch/Social posts"), or null when the value
 * can't be a design's path. Forgiven, as people write paths: a missing leading slash, and repeated
 * or trailing slashes. Not forgiven: "." or ".." segments, and a path with no folder below a team
 * folder.
 */
export function readDesignPath(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const raw = value.trim();
  if (!raw || raw.length > MAX_PATH || CONTROL.test(raw)) return null;
  const segments = raw.split('/').filter((segment) => segment.length > 0);
  if (segments.length < 2 || segments.some((segment) => segment === '.' || segment === '..')) return null;
  return `/${segments.join('/')}`;
}

/** Whether a value is a design's path as an API request must send it: canonical already. */
export function isDesignPath(value: unknown): value is string {
  return typeof value === 'string' && readDesignPath(value) === value;
}
