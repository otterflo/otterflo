import { linksFrom, type WorkspaceLinks, type WorkspaceLinksSource } from '../../common/lib/app-links.js';
import { FileTooLargeError, StorageError } from '../../storage/lib/storage-http.js';
import type { StorageSession } from '../../storage/services/storage-public.client.js';
import type { Author, StorageNode, StorageVersion } from '../../storage/lib/storage.types.js';
import { checkTaskText } from '../../tasks/lib/task-check.js';
import { NOT_TEXT } from '../../tasks/lib/task-file.js';
import { isTaskPath, MAX_TASK_FILE_BYTES, tooLargeMessage } from '../../tasks/lib/task-paths.js';
import { teamFileRefusal } from '../../instructions/lib/team-file.js';
import { memoryFileRefusal, projectFileRefusal } from '../../memory/lib/memory-file-guard.js';
import { holdsIconLine, ICON_KEPT_NOTE, keepIcon } from '../../item-icons/lib/keep-icon.js';
import { MAX_BASE64_BYTES, sizeWords } from './file-bytes.js';
import { checkImage, MAX_IMAGE_BYTES, maybeImage, sizeText } from './images.js';
import { decodeText, mediaTypeFor, normalizePath, pathSegments, splitPath, ToolError } from './paths.js';
import { type ActionNotice, restoredNotice } from '../../runs/lib/action-notices.js';

/** Files larger than this are described, not returned. */
export const MAX_READ_BYTES = 1024 * 1024;
/** At most this many entries per listing or search. */
export const MAX_ENTRIES = 500;
export const MAX_MATCHES = 50;

export interface FileEntry {
  path: string;
  kind: 'folder' | 'file';
  size?: number | null;
  version?: number | null;
  mediaType?: string | null;
  updatedAt: string;
  updatedBy: string;
  /** Its page in the app, when the server knows its address: agents link what they mention with it. */
  url?: string;
}

/** What write_file (and convert_document) saves: text, or bytes with their media type. */
export interface WriteFileInput {
  path: string;
  content: string | Uint8Array;
  baseVersion?: number;
  mediaType?: string;
}

/** "Claude Code for Alex Morgan", or "Alex Morgan" when the person acted directly. */
export function describeAuthor(author: Author | undefined): string {
  if (!author) return 'unknown';
  return author.agent ? `${author.agent.name} for ${author.name}` : author.name;
}

function entry(node: StorageNode, links: WorkspaceLinks | null): FileEntry {
  return {
    path: node.path,
    kind: node.kind,
    ...(node.kind === 'file' ? { size: node.size ?? null, version: node.version ?? null, mediaType: node.mediaType ?? null } : {}),
    updatedAt: node.updatedAt,
    updatedBy: describeAuthor(node.updatedBy),
    ...urlOf(node, links),
  };
}

/** `url`: a file's or a folder's page in the app (a design's and a project's folder too), or nothing. */
function urlOf(node: Pick<StorageNode, 'id' | 'name'>, links: WorkspaceLinks | null): { url?: string } {
  return links ? { url: links.file(node) } : {};
}

const depthOf = (path: string) => pathSegments(path).length;

/** Sorted the way a tree reads: each folder followed by what's inside it. */
const byPath = (a: { path: string }, b: { path: string }) =>
  pathSegments(a.path).join('\u0000').localeCompare(pathSegments(b.path).join('\u0000'), 'en', { sensitivity: 'base' });

/** Turns storage failures into messages an agent can act on. */
function explain(error: unknown, path: string): never {
  if (error instanceof ToolError) throw error;
  if (error instanceof StorageError) {
    if (error.unavailable) throw new ToolError('The storage service is unavailable. Try again in a moment.');
    if (error.status === 403) throw new ToolError(`You don't have access to ${path}.`);
    if (error.status === 404) throw new ToolError(`Nothing at ${path}.`);
    if (error.status === 401) throw new ToolError('Storage access was refused. Try again.');
    throw new ToolError(`${path}: ${error.message}`);
  }
  throw error;
}

/** Content as bytes: a string's UTF-8, else the bytes themselves as a Buffer, never copied. */
function bytesOf(content: string | Uint8Array): Buffer {
  if (typeof content === 'string') return Buffer.from(content, 'utf8');
  return Buffer.isBuffer(content) ? content : Buffer.from(content.buffer, content.byteOffset, content.byteLength);
}

/**
 * `taskProblem` for a task file just written: why it doesn't read cleanly as a task (contracts/
 * tasks-api.md, "Checking before saving"), so the agent fixes its slip in the same run.
 */
function taskProblem(path: string, text: string | null): { taskProblem?: string } {
  if (text === null || !isTaskPath(path)) return {};
  const { error } = checkTaskText(path, text);
  return error ? { taskProblem: error } : {};
}

const tooLarge = (size: number | null) =>
  size === null
    ? `Too large to show (over the limit of ${MAX_READ_BYTES} bytes).`
    : `Too large to show (${size} bytes; the limit is ${MAX_READ_BYTES}).`;

/**
 * The six MCP tools, on top of the storage service's public API, as one person (and agent)
 * with one access token. Results are plain objects; the MCP server sends them as JSON text.
 */
export class WorkspaceFiles {
  /**
   * Whether read_file answers an image with the image itself: false for a run whose model can't
   * see images (contracts/agent-runs.md, "Images in a run"). Set by the MCP controller.
   */
  seesImages = true;

  /**
   * Where items' links in the app come from: listings, reads and writes then give each file and
   * folder its `url`. Set by the MCP controller; without it, answers have no `url`.
   */
  links: WorkspaceLinksSource | null = null;

  /** Hears a restore, for a run's "Done · Undo" line (`action.done`). Set by the MCP controller for runs. */
  onDone: ActionNotice | null = null;

  /**
   * Whose base64 transfers these are, for their limit (file-bytes.ts, `transfers`): the API key,
   * which is a run's own for a run token. Set by the MCP controller.
   */
  transferKey = 'anonymous';

  constructor(private readonly storage: StorageSession) {}

  /** Up to MAX_ENTRIES nodes `depth` levels below a folder, from the storage service's listing. */
  async listFiles(input: { path?: string; depth?: number }) {
    const path = normalizePath(input.path);
    const depth = Math.min(Math.max(input.depth ?? 2, 1), 5);
    const links = await linksFrom(this.links);
    let base: StorageNode | null = null;
    if (path !== '/') {
      base = await this.storage.resolve(path).catch((error) => explain(error, path));
      if (!base) throw new ToolError(`Nothing at ${path}. Use list_files with path "/" to see the team folders.`);
      if (base.kind === 'file') return { path: base.path, entries: [entry(base, links)], truncated: false };
    }
    const listing = await this.storage
      .list({ ...(base ? { under: base.id } : {}), depth, limit: MAX_ENTRIES })
      .catch((error) => explain(error, path));
    // The service lists the shallowest first, so a cut keeps the top levels; shown as a tree reads.
    return {
      path: base?.path ?? '/',
      depth,
      ...(base ? urlOf(base, links) : {}),
      entries: listing.nodes.map((node) => entry(node, links)).sort(byPath),
      truncated: listing.truncated,
    };
  }

  async readFile(input: { path: string; version?: number }) {
    const path = normalizePath(input.path);
    const [node, links] = await Promise.all([this.file(path), linksFrom(this.links)]);
    const read = await this.read(node, path, input.version);
    return links ? { ...read, meta: { ...read.meta, ...urlOf(node, links) } } : read;
  }

  /**
   * read_file with `as: "base64"` (contracts/agent-runs.md, "Files as base64"): the whole file,
   * any kind, up to MAX_BASE64_BYTES, with its details. A larger one is refused by its size
   * before it is read, and never held past the limit.
   */
  async readBase64(input: { path: string; version?: number }) {
    const path = normalizePath(input.path);
    const [node, links] = await Promise.all([this.file(path), linksFrom(this.links)]);
    const wanted = await this.versionOf(node, input.version);
    const tooBig = (size: number | null) =>
      new ToolError(`${node.path} is ${size === null ? `over ${sizeWords(MAX_BASE64_BYTES)}` : sizeWords(size)}; read_file gives files as base64 up to ${sizeWords(MAX_BASE64_BYTES)}.`);
    if (wanted.size !== null && wanted.size > MAX_BASE64_BYTES) throw tooBig(wanted.size);
    const content = await this.storage.readContent(node.id, wanted.version ?? undefined, { maxBytes: MAX_BASE64_BYTES }).catch((error) => {
      if (error instanceof FileTooLargeError) throw tooBig(null);
      return explain(error, path);
    });
    // The type the file was saved with, else what storage answered with.
    const meta = this.meta(node, content.version ?? wanted.version, content.bytes.length, wanted.mediaType ?? content.mediaType);
    // Encoded straight from the bytes storage gave, never copied first.
    const bytes = Buffer.from(content.bytes.buffer, content.bytes.byteOffset, content.bytes.byteLength);
    return { ...meta, ...(links ? urlOf(node, links) : {}), contentBase64: bytes.toString('base64') };
  }

  /** read_file's answer for a file: its details, and its text, its image or a note. */
  private async read(node: StorageNode, path: string, version: number | undefined) {
    // Read a version by its number, so the content is the one whose size is checked here.
    const wanted = await this.versionOf(node, version);
    // An image comes back as an image (contracts/agent-runs.md, "Images in a run"); a file that
    // isn't one after all reads on as below.
    if (maybeImage(node.path, wanted.mediaType)) {
      const shown = await this.readImage(node, wanted, path);
      if (shown) return shown;
    }
    if (wanted.size !== null && wanted.size > MAX_READ_BYTES) {
      return { meta: this.meta(node, wanted.version, wanted.size, wanted.mediaType), text: null, note: tooLarge(wanted.size), image: null };
    }
    // Never holds more than the limit, even when the content is larger than its size said.
    const content = await this.storage
      .readContent(node.id, wanted.version ?? undefined, { maxBytes: MAX_READ_BYTES })
      .catch((error) => (error instanceof FileTooLargeError ? null : explain(error, path)));
    if (!content) {
      return { meta: this.meta(node, wanted.version, wanted.size, wanted.mediaType), text: null, note: tooLarge(wanted.size), image: null };
    }
    const meta = this.meta(node, content.version ?? wanted.version, content.bytes.length, content.mediaType);
    const text = decodeText(content.bytes);
    if (text === null) return { meta, text: null, note: 'Binary file: only its details are shown.', image: null };
    return { meta, text, note: null, image: null };
  }

  /** read_file on what may be an image: the image, its details with a note, or null when it isn't one. */
  private async readImage(node: StorageNode, wanted: { version: number | null; size: number | null; mediaType: string | null }, path: string) {
    const details = (note: string) => ({ meta: this.meta(node, wanted.version, wanted.size, wanted.mediaType), text: null, note, image: null });
    const tooBig = (size: number | null) =>
      details(`This image is ${size === null ? 'over 5 MiB' : sizeText(size)}, and images are shown up to 5 MiB, so only its details are shown.`);
    if (wanted.size !== null && wanted.size > MAX_IMAGE_BYTES) return tooBig(wanted.size);
    const content = await this.storage
      .readContent(node.id, wanted.version ?? undefined, { maxBytes: MAX_IMAGE_BYTES })
      .catch((error) => (error instanceof FileTooLargeError ? null : explain(error, path)));
    if (!content) return tooBig(null);
    const checked = checkImage(content.bytes);
    if (checked.kind === 'not-image') return null;
    const meta = this.meta(node, content.version ?? wanted.version, content.bytes.length, checked.kind === 'image' ? checked.mimeType : content.mediaType);
    if (checked.kind === 'refused') return { meta, text: null, note: checked.note, image: null };
    if (!this.seesImages) return { meta, text: null, note: "This is an image, and the run's model can't see images, so only its details are shown.", image: null };
    return { meta: { ...meta, width: checked.width, height: checked.height }, text: null, note: null, image: { data: checked.data, mimeType: checked.mimeType } };
  }

  /** The version read_file reads, with its size: the latest, or `version` from the file's history. */
  private async versionOf(node: StorageNode, version: number | undefined) {
    if (version === undefined || version === node.version) {
      return { version: node.version ?? null, size: node.size ?? null, mediaType: node.mediaType ?? null };
    }
    const versions = await this.storage.versions(node.id).catch((error) => explain(error, node.path));
    const found = versions.find((v) => v.version === version);
    if (!found) throw new ToolError(`${node.path} has no version ${version}. Use list_versions to see its versions.`);
    return { version: found.version, size: found.size, mediaType: found.mediaType ?? null };
  }

  /**
   * Creates the file (and any missing folders) or saves a new version of it. `content` is text,
   * or bytes with their `mediaType` (the document tools' files, contracts/documents.md).
   */
  async writeFile(input: WriteFileInput) {
    const path = normalizePath(input.path);
    if (depthOf(path) < 2) {
      throw new ToolError('Write to a file inside a team folder, for example /General/notes.md.');
    }
    // A team folder's own AGENTS.md is its team's instructions: agents change it through update_instructions.
    const teamFile = teamFileRefusal(path);
    if (teamFile) throw new ToolError(teamFile);
    // A memory file is what Otterflo remembers: agents change it through remember (contracts/memory.md).
    await this.refuseMemoryFile(path);
    let text = typeof input.content === 'string' ? input.content : null;
    const { parent, name } = splitPath(path);
    const [existing, links] = await Promise.all([this.storage.resolve(path).catch((error) => explain(error, path)), linksFrom(this.links)]);
    // Agents never set icons (contracts/icons-and-design-links.md): a changed or added `icon:` line goes back as it was.
    let iconKept = false;
    if (text !== null && holdsIconLine(path) && existing?.kind !== 'folder') {
      const previous = existing ? await this.currentText(existing) : null;
      // A file whose text can't be read now (not text, too large) is left as written.
      if (!existing || previous !== null) {
        const kept = keepIcon(previous, text);
        text = kept.text;
        iconKept = kept.kept;
      }
    }
    // Bytes as they came (a view, never a copy), or the text's.
    const bytes = text !== null ? Buffer.from(text, 'utf8') : bytesOf(input.content);
    const iconNote = iconKept ? { note: ICON_KEPT_NOTE } : {};

    if (existing) {
      if (existing.kind === 'folder') throw new ToolError(`${existing.path} is a folder.`);
      const baseVersion = input.baseVersion ?? existing.version ?? 1;
      try {
        const saved = await this.storage.saveContent(
          existing.id,
          baseVersion,
          bytes,
          input.mediaType ?? (existing.mediaType && existing.mediaType.startsWith('text/') ? existing.mediaType : mediaTypeFor(name)),
        );
        return {
          path: saved.node.path,
          version: saved.version.version,
          size: saved.version.size,
          created: false,
          ...taskProblem(saved.node.path, text),
          ...iconNote,
          ...urlOf(saved.node, links),
        };
      } catch (error) {
        if (error instanceof StorageError && error.status === 409) throw this.conflict(existing.path, baseVersion, error.current);
        explain(error, path);
      }
    }

    if (input.baseVersion !== undefined) {
      throw new ToolError(`There is no file at ${path} (it may have been moved or deleted). Leave out baseVersion to create it.`);
    }
    const folder = await this.folder(parent);
    try {
      const created = await this.storage.createFile(folder.id, name, bytes, input.mediaType ?? mediaTypeFor(name));
      return {
        path: created.node.path,
        version: created.version.version,
        size: created.version.size,
        created: true,
        ...taskProblem(created.node.path, text),
        ...iconNote,
        ...urlOf(created.node, links),
      };
    } catch (error) {
      if (error instanceof StorageError && error.status === 409) {
        throw new ToolError(`${path} was created by someone else just now. Read it, then write again with its version as baseVersion.`);
      }
      explain(error, path);
    }
  }

  /** Up to MAX_MATCHES files and folders whose name contains the query, found by the storage service. */
  async searchFiles(input: { query: string }) {
    const query = input.query.trim();
    if (!query) throw new ToolError('Search for part of a file or folder name.');
    const [listing, links] = await Promise.all([this.storage.list({ match: query, limit: MAX_MATCHES }).catch((error) => explain(error, '/')), linksFrom(this.links)]);
    return { query: input.query, matches: listing.nodes.map((node) => entry(node, links)).sort(byPath), truncated: listing.truncated };
  }

  /**
   * A file's latest bytes for the document tools (contracts/documents.md): never more than
   * `maxBytes`, refused before reading when the file says it is larger.
   */
  async readBytes(input: { path: string; maxBytes: number }) {
    const path = normalizePath(input.path);
    const node = await this.file(path);
    const tooBig = () => new ToolError(`${node.path} is larger than ${Math.round(input.maxBytes / 1024 / 1024)} MiB, so it isn't read.`);
    if (node.size != null && node.size > input.maxBytes) throw tooBig();
    const content = await this.storage.readContent(node.id, undefined, { maxBytes: input.maxBytes }).catch((error) => {
      if (error instanceof FileTooLargeError) throw tooBig();
      return explain(error, path);
    });
    return { meta: this.meta(node, content.version ?? node.version ?? null, content.bytes.length, content.mediaType), bytes: content.bytes };
  }

  async listVersions(input: { path: string }) {
    const path = normalizePath(input.path);
    const node = await this.file(path);
    const versions = await this.storage.versions(node.id).catch((error) => explain(error, path));
    return {
      path: node.path,
      versions: versions.map((v) => ({
        version: v.version,
        size: v.size,
        createdAt: v.createdAt,
        by: describeAuthor(v.createdBy),
        ...(v.restoredFrom ? { restoredFrom: v.restoredFrom } : {}),
      })),
    };
  }

  /** Rewinds a file to an earlier version; the result is a new version. */
  async restoreVersion(input: { path: string; version: number }) {
    const path = normalizePath(input.path);
    const teamFile = teamFileRefusal(path);
    if (teamFile) throw new ToolError(teamFile);
    await this.refuseMemoryFile(path);
    const node = await this.file(path);
    const before = node.version;
    const restored = await this.storage.restore(node.id, input.version).catch((error) => explain(error, path));
    // Undone by restoring the version this one replaced: both stay in the file's history. Nothing to undo when it was that one already.
    if (restored.version.version !== before) this.onDone?.(restoredNotice(restored.node.path, input.version, { nodeId: node.id, version: before }));
    return {
      path: restored.node.path,
      version: restored.version.version,
      restoredFrom: input.version,
      ...(await this.restoredProblem(restored.node, restored.version)),
    };
  }

  /** Throws the file tools' refusal for a memory file (contracts/memory.md, "Agents and the files"), or a new project.md beside one. */
  private async refuseMemoryFile(path: string): Promise<void> {
    const isFile = async (at: string) => (await this.storage.resolve(at).catch(() => null))?.kind === 'file';
    const refusal = (await memoryFileRefusal(path, (folder) => isFile(`${folder}/project.md`))) ?? (await projectFileRefusal(path, isFile));
    if (refusal) throw new ToolError(refusal);
  }

  /** A file's latest text, for keeping its icon line; null when it isn't text or is too large to be a task file. */
  private async currentText(node: StorageNode): Promise<string | null> {
    const content = await this.storage
      .readContent(node.id, undefined, { maxBytes: MAX_TASK_FILE_BYTES })
      .catch((error) => (error instanceof FileTooLargeError ? null : explain(error, node.path)));
    return content ? decodeText(content.bytes) : null;
  }

  /** `taskProblem` for the version a task file was rewound to. Nothing when it can't be read back. */
  private async restoredProblem(node: StorageNode, version: StorageVersion): Promise<{ taskProblem?: string }> {
    if (!isTaskPath(node.path)) return {};
    if (version.size > MAX_TASK_FILE_BYTES) return { taskProblem: tooLargeMessage('This task file') };
    const content = await this.storage.readContent(node.id, version.version, { maxBytes: MAX_TASK_FILE_BYTES }).catch(() => null);
    if (!content) return {};
    const text = decodeText(content.bytes);
    return text === null ? { taskProblem: NOT_TEXT } : taskProblem(node.path, text);
  }

  /**
   * What a path holds now, or null: a tool that writes there reads it before and after (generate_image,
   * for its "Done · Undo" line and the version it replaced).
   */
  async nodeAt(path: string): Promise<StorageNode | null> {
    const at = normalizePath(path);
    return this.storage.resolve(at).catch((error) => explain(error, at));
  }

  /**
   * Throws what writeFile would refuse at `path` before anything is written: a path outside a team
   * folder, a team's own AGENTS.md, a memory file, a folder there, or a folder the caller can't
   * reach (the nearest one that is there; writeFile makes the rest). generate_image checks its
   * `saveTo` so, before it spends anything. The storage service still decides the write itself.
   */
  async checkWrite(path: string): Promise<void> {
    const at = normalizePath(path);
    if (depthOf(at) < 2) throw new ToolError('Write to a file inside a team folder, for example /General/notes.md.');
    const teamFile = teamFileRefusal(at);
    if (teamFile) throw new ToolError(teamFile);
    await this.refuseMemoryFile(at);
    const existing = await this.storage.resolve(at).catch((error) => explain(error, at));
    if (existing) {
      if (existing.kind === 'folder') throw new ToolError(`${existing.path} is a folder.`);
      return;
    }
    for (let folder = splitPath(at).parent; depthOf(folder) >= 1; folder = splitPath(folder).parent) {
      const node = await this.storage.resolve(folder).catch((error) => explain(error, folder));
      if (!node) continue;
      if (node.kind === 'file') throw new ToolError(`${node.path} is a file, not a folder.`);
      return;
    }
    throw new ToolError(`There is no team folder "${pathSegments(at)[0]}". Use list_files with path "/" to see them.`);
  }

  protected async file(path: string): Promise<StorageNode> {
    if (path === '/') throw new ToolError('Give the path of a file, for example /General/notes.md.');
    const node = await this.storage.resolve(path).catch((error) => explain(error, path));
    if (!node) throw new ToolError(`No file at ${path}. Use list_files or search_files to find it.`);
    if (node.kind === 'folder') throw new ToolError(`${node.path} is a folder. Use list_files to see what's in it.`);
    return node;
  }

  /** The folder at `path`, creating missing folders below the team folder. */
  private async folder(path: string): Promise<StorageNode> {
    const node = await this.storage.resolve(path).catch((error) => explain(error, path));
    if (node) {
      if (node.kind === 'file') throw new ToolError(`${node.path} is a file, not a folder.`);
      return node;
    }
    if (depthOf(path) === 1) {
      throw new ToolError(`There is no team folder "${pathSegments(path)[0]}". Use list_files with path "/" to see them.`);
    }
    const { parent, name } = splitPath(path);
    const above = await this.folder(parent);
    try {
      return await this.storage.createFolder(above.id, name);
    } catch (error) {
      if (error instanceof StorageError && error.status === 409) {
        const raced = await this.storage.resolve(path).catch(() => null);
        if (raced?.kind === 'folder') return raced;
      }
      explain(error, path);
    }
  }

  private meta(node: StorageNode, version: number | null, size: number | null, mediaType: string | null) {
    return {
      path: node.path,
      version,
      latestVersion: node.version ?? null,
      size,
      mediaType,
      updatedAt: node.updatedAt,
      updatedBy: describeAuthor(node.updatedBy),
    };
  }

  private conflict(path: string, baseVersion: number, current?: StorageVersion): ToolError {
    if (!current) return new ToolError(`Not saved: ${path} changed after version ${baseVersion}. Read it again, then write.`);
    return new ToolError(
      `Not saved: ${path} changed after version ${baseVersion}. It is now at version ${current.version} ` +
        `(saved by ${describeAuthor(current.createdBy)} at ${current.createdAt}). ` +
        `Read it again, then write with baseVersion ${current.version}.`,
    );
  }
}

/**
 * Where a run's writes through the MCP tools may go. Each part refuses on its own:
 * - `folder`: a run kept to one folder (`writeScope`, contracts/onboarding.md) writes inside it only;
 *   a fix run's is one file (`file: true`, contracts/agent-runs.md, "Fix with agent").
 * - `helper`: a helper's scope (contracts/agent-swarms.md, "Scope"): inside its `write` paths, and its
 *   `shared` files only through write_file with baseVersion.
 * - `held`: a lead's own writes stay out of a working helper's `write` paths (`scope_held`).
 */
export interface WriteGuard {
  folder?: { path: string; file?: boolean };
  helper?: { write: string[]; shared: string[] };
  /** The working helper whose scope holds a path, or null: read at each write, since helpers end meanwhile. */
  held?: (path: string) => Promise<{ helper: string; path: string } | null>;
  /** More of the guard, read at the first write only: a run's reads stay free of it (RunScopeService.writesOf). */
  extra?: () => Promise<WriteGuard | null>;
}

/** How a write changes a file: a whole new version (write_file and convert_document), or a rewind (restore_version). */
export type WriteKind = { kind: 'write'; baseVersion?: number } | { kind: 'restore' } | { kind: 'other' };

/** "/A", "/A and /B", "/A, /B and /C". */
function pathsWords(paths: readonly string[]): string {
  if (paths.length <= 1) return paths[0] ?? 'nothing';
  return `${paths.slice(0, -1).join(', ')} and ${paths.at(-1)}`;
}

/** Whether `path` is `folder` or inside it, regardless of case, at whole names. */
function within(path: string, folder: string): boolean {
  const p = path.toLowerCase();
  const f = folder.toLowerCase().replace(/\/+$/, '');
  return p === f || p.startsWith(`${f}/`);
}

/**
 * Why a guard refuses a change to `input` (normalized), or null when it may go: the first part that
 * refuses. Tool errors carry the contract's code (`scope_outside`, `scope_held`) for a helper and a lead.
 */
export async function guardRefusal(guard: WriteGuard, input: string, how: WriteKind = { kind: 'write' }): Promise<ToolError | null> {
  const path = normalizePath(input);
  const folder = guard.folder;
  if (folder?.file && path !== folder.path) return new ToolError(`This run can only change ${folder.path}.`);
  if (folder && !folder.file && !path.startsWith(`${folder.path}/`)) return new ToolError(`This run can only change files in ${folder.path}.`);
  const scope = guard.helper;
  if (scope) {
    const written = scope.write.some((write) => within(path, write));
    const shared = !written && scope.shared.some((file) => within(path, file));
    if (!written && !shared) {
      return new ToolError(`This helper may change only ${pathsWords(scope.write)}. Say what else needs changing in your summary.`, 'scope_outside');
    }
    // Shared files change only through write_file with baseVersion, a new version each time, never overwritten unseen.
    if (shared && !(how.kind === 'write' && how.baseVersion !== undefined)) {
      return new ToolError(
        `${path} is shared with other helpers: change it only with write_file and the baseVersion you read, so nobody's change is overwritten.`,
        'scope_outside',
      );
    }
  }
  const held = guard.held ? await guard.held(path) : null;
  if (held) return new ToolError(`${held.path} is ${held.helper}'s until it ends. Change it once ${held.helper} ended, or ask it with message_helper.`, 'scope_held');
  const more = guard.extra ? await guard.extra() : null;
  return more ? guardRefusal(more, path, how) : null;
}

/**
 * The files of a run whose writes are kept somewhere (WriteGuard): it reads as any run of its person
 * does, and writes and restores only where its guard lets it.
 */
export class ScopedWorkspaceFiles extends WorkspaceFiles {
  private readonly guard: WriteGuard;

  constructor(storage: StorageSession, scope: { path: string; file?: boolean } | WriteGuard) {
    super(storage);
    this.guard = 'path' in scope ? { folder: scope as { path: string; file?: boolean } } : scope;
  }

  private async inside(input: string, how: WriteKind): Promise<void> {
    const refusal = await guardRefusal(this.guard, input, how);
    if (refusal) throw refusal;
  }

  override async writeFile(input: WriteFileInput) {
    await this.inside(input.path, { kind: 'write', ...(input.baseVersion !== undefined ? { baseVersion: input.baseVersion } : {}) });
    return super.writeFile(input);
  }

  override async checkWrite(path: string) {
    await this.inside(path, { kind: 'write' });
    return super.checkWrite(path);
  }

  override async restoreVersion(input: { path: string; version: number }) {
    await this.inside(input.path, { kind: 'restore' });
    return super.restoreVersion(input);
  }
}
