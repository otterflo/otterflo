// Workspace paths follow contracts/storage-api.yaml: "/" + names joined by "/", starting
// with the share root, and names compared without case.

export function normalizeWorkspacePath(input: string): string {
  const raw = input.trim();
  if (raw.includes('\0')) throw new Error('Paths cannot contain NUL characters.');
  const segments = raw.split('/').filter((segment) => segment.length > 0);
  for (const segment of segments) {
    if (segment === '.' || segment === '..') throw new Error(`Paths cannot contain "${segment}".`);
  }
  return `/${segments.join('/')}`;
}

export function samePath(a: string, b: string): boolean {
  return a.toLowerCase() === b.toLowerCase();
}

/** Whether `path` is inside `folder` ("/" contains everything). */
export function isInside(path: string, folder: string): boolean {
  if (folder === '/') return path !== '/';
  return path.toLowerCase().startsWith(`${folder.toLowerCase()}/`);
}

/** `folder` + a path relative to it. */
export function joinWorkspacePath(folder: string, relative: string): string {
  if (!relative) return folder;
  return folder === '/' ? `/${relative}` : `${folder}/${relative}`;
}

/** The part of `path` below `folder`, without a leading slash. */
export function relativeTo(path: string, folder: string): string {
  return folder === '/' ? path.slice(1) : path.slice(folder.length + 1);
}

/** Whether a storage name is valid: 1–255 bytes of UTF-8, no `/` or NUL, not `.` or `..`. */
export function isValidName(name: string): boolean {
  return name.length > 0 && name !== '.' && name !== '..' && !/[/\0]/.test(name) && Buffer.byteLength(name) <= 255;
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
  cjs: 'text/javascript; charset=utf-8',
  xml: 'application/xml',
  svg: 'image/svg+xml',
  yaml: 'application/yaml',
  yml: 'application/yaml',
  toml: 'application/toml',
  sql: 'application/sql',
  py: 'text/x-python; charset=utf-8',
  sh: 'text/x-shellscript; charset=utf-8',
  png: 'image/png',
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  gif: 'image/gif',
  webp: 'image/webp',
  pdf: 'application/pdf',
  zip: 'application/zip',
  gz: 'application/gzip',
};

const strictUtf8 = new TextDecoder('utf-8', { fatal: true });

/** The media type for a new file, from its extension, or from whether its bytes look like text. */
export function mediaTypeFor(name: string, bytes: Uint8Array): string {
  const extension = name.includes('.') ? (name.split('.').pop() ?? '').toLowerCase() : '';
  const known = MEDIA_TYPES[extension];
  if (known) return known;
  if (bytes.subarray(0, 8192).includes(0)) return 'application/octet-stream';
  try {
    strictUtf8.decode(bytes);
    return 'text/plain; charset=utf-8';
  } catch {
    return 'application/octet-stream';
  }
}
