/** A problem the agent can fix (bad path, missing file, stale version): returned as a tool error. */
export class ToolError extends Error {
  constructor(
    message: string,
    /** A contract's code for it, sent beside the text as `_meta.otterflo.error` (`scope_outside`, `scope_held`). */
    readonly code?: string,
  ) {
    super(message);
    this.name = 'ToolError';
  }
}

/**
 * A workspace path in canonical form: "/" + names joined by "/", the first being the team
 * folder ("/General/notes.md"). A missing leading slash, repeated slashes and a trailing slash
 * are forgiven; "." and ".." are not.
 */
export function normalizePath(input: string | undefined): string {
  const raw = (input ?? '/').trim();
  if (raw.includes('\0')) throw new ToolError('Paths cannot contain NUL characters.');
  const segments = raw.split('/').filter((segment) => segment.length > 0);
  for (const segment of segments) {
    if (segment === '.' || segment === '..') {
      throw new ToolError(`Paths cannot contain "${segment}". Use full paths such as /General/notes.md.`);
    }
    if (Buffer.byteLength(segment) > 255) throw new ToolError(`"${segment.slice(0, 40)}…" is longer than 255 bytes.`);
  }
  return `/${segments.join('/')}`;
}

export function pathSegments(path: string): string[] {
  return path.split('/').filter(Boolean);
}

/** "/General/a/b.md" → { parent: "/General/a", name: "b.md" }. */
export function splitPath(path: string): { parent: string; name: string } {
  const segments = pathSegments(path);
  const name = segments.pop() ?? '';
  return { parent: `/${segments.join('/')}`, name };
}

/** Names are unique within a folder regardless of case, so paths compare the same way. */
export function samePath(a: string, b: string): boolean {
  return a.toLowerCase() === b.toLowerCase();
}

/** Whether `path` is inside `folder` ("/" contains everything). */
export function isInside(path: string, folder: string): boolean {
  if (folder === '/') return path !== '/';
  return path.toLowerCase().startsWith(`${folder.toLowerCase()}/`);
}

const MEDIA_TYPES: Record<string, string> = {
  md: 'text/markdown; charset=utf-8',
  markdown: 'text/markdown; charset=utf-8',
  txt: 'text/plain; charset=utf-8',
  text: 'text/plain; charset=utf-8',
  log: 'text/plain; charset=utf-8',
  json: 'application/json',
  csv: 'text/csv; charset=utf-8',
  tsv: 'text/tab-separated-values; charset=utf-8',
  html: 'text/html; charset=utf-8',
  htm: 'text/html; charset=utf-8',
  css: 'text/css; charset=utf-8',
  js: 'text/javascript; charset=utf-8',
  mjs: 'text/javascript; charset=utf-8',
  xml: 'application/xml',
  svg: 'image/svg+xml',
  yaml: 'application/yaml',
  yml: 'application/yaml',
  toml: 'application/toml',
  sql: 'application/sql',
  py: 'text/x-python; charset=utf-8',
  sh: 'text/x-shellscript; charset=utf-8',
};

/** The media type for text written to `name`, from its extension. */
export function mediaTypeFor(name: string): string {
  const extension = name.includes('.') ? name.split('.').pop()!.toLowerCase() : '';
  return MEDIA_TYPES[extension] ?? 'text/plain; charset=utf-8';
}

const strictUtf8 = new TextDecoder('utf-8', { fatal: true });

/** The bytes as text, or null when they look binary (invalid UTF-8, or NUL bytes). */
export function decodeText(bytes: Uint8Array): string | null {
  if (bytes.subarray(0, 8192).includes(0)) return null;
  try {
    return strictUtf8.decode(bytes);
  } catch {
    return null;
  }
}
