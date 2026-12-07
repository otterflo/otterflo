// A helper's scope in a repo (contracts/github.md, "Agents a run starts", "Inside the scope"):
// which files of a push a helper may change. One rule, kept alike on every side that checks it:
// the runner's git proxy for its own runs and the deployment's git proxy for a server's run
// (apps/runner/src/repo_scope.rs), and this API's check of a server's push that asks. Both sides'
// tests read the same cases, apps/runner/src/testdata/repo-scope.json: a change to the rule
// changes both sides, and the cases with them. Framework-free.
//
// - A path splits at `/` into names. Empty names and `.` are dropped, so a leading `/` or `./`, a
//   trailing `/` and `//` change nothing.
// - Names compare whole, as the workspace compares them (`nameKey`): regardless of case and of
//   composed or decomposed accents. `src/pricing` holds `src/Pricing/table.tsx`, never
//   `src/pricing-old.ts`.
// - Nothing is decoded or resolved. A path with a name that is `..`, or that holds a backslash, a
//   control character or a percent-escape of `/`, `\`, `.` or `%`, is never inside a scope, and as
//   a scope path holds nothing; so does a path with no names. A layer that decodes or resolves
//   paths can't read one of them as a path inside the scope.

/** Percent-escapes of `/`, `\`, `.` and `%`, in either case. */
const ESCAPE = /%(?:2f|5c|2e|25)/i;
/** U+0000 to U+001F and U+007F to U+009F. */
const CONTROL = /[\u0000-\u001f\u007f-\u009f]/;

/** A path's names, or null when the rule never reads it as a path. */
export function scopeNames(path: string): string[] | null {
  if (typeof path !== 'string') return null;
  const names: string[] = [];
  for (const name of path.split('/')) {
    if (name === '' || name === '.') continue;
    if (name === '..' || name.includes('\\') || CONTROL.test(name) || ESCAPE.test(name)) return null;
    names.push(name);
  }
  return names;
}

/**
 * The form two names compare in, the workspace's (`name_key` in apps/storage/src/names.rs):
 * composed, upper-cased, then lower-cased, which folds Greek final sigma and `ß` too.
 */
export function nameKey(name: string): string {
  return name.normalize('NFC').toUpperCase().toLowerCase().normalize('NFC');
}

/** Whether `names` begins with every name of `prefix`. */
function startsWith(names: readonly string[], prefix: readonly string[]): boolean {
  return prefix.length <= names.length && prefix.every((name, index) => name === names[index] || nameKey(name) === nameKey(names[index]!));
}

/** Whether `path`, a file in a repo, is inside `scope`, a path in the same repo. */
export function isInsideScope(path: string, scope: string): boolean {
  const file = scopeNames(path);
  const root = scopeNames(scope);
  return !!file && !!root && root.length > 0 && startsWith(file, root);
}

/**
 * A helper's `write` paths (workspace paths) in the repo mounted at `repoPath` (a workspace path):
 * null when one of them is the repo's folder or holds it (the whole repo); otherwise the names
 * below the repo's folder of those inside it, as they spell them, each once, in order. `[]`:
 * nothing in the repo.
 */
export function repoScope(write: readonly string[], repoPath: string): string[] | null {
  const repo = scopeNames(repoPath);
  if (!repo?.length) return [];
  const inside: string[][] = [];
  for (const path of write) {
    const names = scopeNames(path);
    if (!names?.length) continue;
    if (startsWith(repo, names)) return null;
    if (!startsWith(names, repo)) continue;
    const below = names.slice(repo.length);
    if (!inside.some((known) => known.length === below.length && startsWith(known, below))) inside.push(below);
  }
  return inside.map((names) => names.join('/'));
}

/** The files outside a helper's scope in a repo (`repoScope`'s paths), in their order. */
export function outsideScope(files: readonly string[], scope: readonly string[]): string[] {
  return files.filter((file) => !scope.some((root) => isInsideScope(file, root)));
}
