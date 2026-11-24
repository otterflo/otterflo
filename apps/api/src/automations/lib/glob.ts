// Path globs for event triggers (contracts/automations.md, "Event"): relative to the automation's
// folder, ignoring letter case. `*` within a name, `**` any number of folders, `?` one
// character, `{a,b}` either. Framework-free.

export class GlobError extends Error {}

const escape = (text: string) => text.replace(/[.+^$(){}|[\]\\]/g, '\\$&');

/** A glob as a regular expression over a relative path (`reports/q4.csv`). */
export function globToRegExp(glob: string): RegExp {
  let source = '';
  let braces = 0;
  for (let i = 0; i < glob.length; i++) {
    const char = glob[i]!;
    if (char === '*') {
      if (glob[i + 1] === '*') {
        // `**/` is any number of folders, none included; `**` at the end is anything.
        const slash = glob[i + 2] === '/';
        source += slash ? '(?:[^/]*/)*' : '.*';
        i += slash ? 2 : 1;
      } else {
        source += '[^/]*';
      }
    } else if (char === '?') {
      source += '[^/]';
    } else if (char === '{') {
      braces++;
      source += '(?:';
    } else if (char === '}' && braces > 0) {
      braces--;
      source += ')';
    } else if (char === ',' && braces > 0) {
      source += '|';
    } else {
      source += escape(char);
    }
  }
  if (braces) throw new GlobError('A glob has a "{" without its "}".');
  return new RegExp(`^${source}$`, 'i');
}

/** Checks a glob and tidies it: no leading slash, no "." or ".." folders. */
export function checkGlob(glob: string): string {
  const tidy = glob.trim().replace(/^\/+/, '');
  if (!tidy) throw new GlobError('A path glob needs at least one character, such as "*.md" or "reports/**".');
  if (/[\u0000-\u001f]/.test(tidy)) throw new GlobError('A path glob has no control characters.');
  if (tidy.split('/').some((segment) => segment === '.' || segment === '..')) throw new GlobError('A path glob has no "." or ".." folders.');
  globToRegExp(tidy);
  return tidy;
}

/**
 * Whether `path` (a workspace path) is inside `folder` and, with a glob, matches it relative to
 * the folder. Letter case is ignored, as for folder names.
 */
export function matchesFolder(path: string, folder: string, glob: string | null): boolean {
  const base = folder.replace(/\/+$/, '').toLowerCase();
  const lower = path.toLowerCase();
  if (!lower.startsWith(`${base}/`)) return false;
  if (!glob) return true;
  return globToRegExp(glob).test(path.slice(base.length + 1));
}
