// A task's `design` key: the workspace path of a `.design` folder (contracts/design.md, "Design
// requests"; contracts/tasks-api.md). Framework-free.

const MAX_PATH = 4096;
const CONTROL = /[\u0000-\u001f\u007f]/;

/**
 * The path in canonical form ("/Marketing/projects/Spring launch/social-posts.design"), or null when the
 * value isn't the path of a design. Forgiven, as people write paths: a missing leading slash, and
 * repeated or trailing slashes. Not forgiven: "." or ".." segments, a path with no team folder,
 * and a last name that doesn't end in ".design" (any case).
 */
export function readDesignPath(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const raw = value.trim();
  if (!raw || raw.length > MAX_PATH || CONTROL.test(raw)) return null;
  const segments = raw.split('/').filter((segment) => segment.length > 0);
  if (segments.length < 2 || segments.some((segment) => segment === '.' || segment === '..')) return null;
  const name = segments.at(-1)!;
  if (!/^.+\.design$/i.test(name)) return null;
  return `/${segments.join('/')}`;
}

/** Whether a value is a design's path as an API request must send it: canonical already. */
export function isDesignPath(value: unknown): value is string {
  return typeof value === 'string' && readDesignPath(value) === value;
}
