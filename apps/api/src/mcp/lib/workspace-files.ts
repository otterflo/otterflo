import { StorageError } from '../../storage/lib/storage-http.js';
import type { StorageSession } from '../../storage/services/storage-public.client.js';
import type { Author, StorageNode, StorageVersion } from '../../storage/lib/storage.types.js';
import {
  decodeText,
  isInside,
  mediaTypeFor,
  normalizePath,
  pathSegments,
  samePath,
  splitPath,
  ToolError,
} from './paths.js';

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
}

/** "Claude Code for Priya Shah", or "Priya Shah" when the person acted directly. */
export function describeAuthor(author: Author | undefined): string {
  if (!author) return 'unknown';
  return author.agent ? `${author.agent.name} for ${author.name}` : author.name;
}

function entry(node: StorageNode): FileEntry {
  return {
    path: node.path,
    kind: node.kind,
    ...(node.kind === 'file' ? { size: node.size ?? null, version: node.version ?? null, mediaType: node.mediaType ?? null } : {}),
    updatedAt: node.updatedAt,
    updatedBy: describeAuthor(node.updatedBy),
  };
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

/**
 * The six MCP tools, on top of the storage service's public API, as one person (and agent)
 * with one access token. Results are plain objects; the MCP server sends them as JSON text.
 */
export class WorkspaceFiles {
  constructor(private readonly storage: StorageSession) {}

  async listFiles(input: { path?: string; depth?: number }) {
    const path = normalizePath(input.path);
    const depth = Math.min(Math.max(input.depth ?? 2, 1), 5);
    const { nodes } = await this.storage.tree().catch((error) => explain(error, path));

    let base = '/';
    if (path !== '/') {
      const node = nodes.find((n) => samePath(n.path, path));
      if (!node) throw new ToolError(`Nothing at ${path}. Use list_files with path "/" to see the team folders.`);
      if (node.kind === 'file') return { path: node.path, entries: [entry(node)], truncated: false };
      base = node.path;
    }
    const baseDepth = depthOf(base);
    const inside = nodes
      .filter((n) => isInside(n.path, base) && depthOf(n.path) - baseDepth <= depth)
      .sort(byPath);
    return {
      path: base,
      depth,
      entries: inside.slice(0, MAX_ENTRIES).map(entry),
      truncated: inside.length > MAX_ENTRIES,
    };
  }

  async readFile(input: { path: string; version?: number }) {
    const path = normalizePath(input.path);
    const node = await this.file(path);
    if (input.version === undefined && (node.size ?? 0) > MAX_READ_BYTES) {
      return { meta: this.meta(node, node.version ?? null, node.size ?? null, node.mediaType ?? null), text: null, note: `Too large to show (${node.size} bytes; the limit is ${MAX_READ_BYTES}).` };
    }
    const content = await this.storage.readContent(node.id, input.version).catch((error) => explain(error, path));
    const meta = this.meta(node, content.version ?? input.version ?? node.version ?? null, content.bytes.length, content.mediaType);
    if (content.bytes.length > MAX_READ_BYTES) {
      return { meta, text: null, note: `Too large to show (${content.bytes.length} bytes; the limit is ${MAX_READ_BYTES}).` };
    }
    const text = decodeText(content.bytes);
    if (text === null) return { meta, text: null, note: 'Binary file: only its details are shown.' };
    return { meta, text, note: null };
  }

  /** Creates the file (and any missing folders) or saves a new version of it. */
  async writeFile(input: { path: string; content: string; baseVersion?: number }) {
    const path = normalizePath(input.path);
    if (depthOf(path) < 2) {
      throw new ToolError('Write to a file inside a team folder, for example /General/notes.md.');
    }
    const bytes = Buffer.from(input.content, 'utf8');
    const { parent, name } = splitPath(path);
    const existing = await this.storage.resolve(path).catch((error) => explain(error, path));

    if (existing) {
      if (existing.kind === 'folder') throw new ToolError(`${existing.path} is a folder.`);
      const baseVersion = input.baseVersion ?? existing.version ?? 1;
      try {
        const saved = await this.storage.saveContent(
          existing.id,
          baseVersion,
          bytes,
          existing.mediaType && existing.mediaType.startsWith('text/') ? existing.mediaType : mediaTypeFor(name),
        );
        return { path: saved.node.path, version: saved.version.version, size: saved.version.size, created: false };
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
      const created = await this.storage.createFile(folder.id, name, bytes, mediaTypeFor(name));
      return { path: created.node.path, version: created.version.version, size: created.version.size, created: true };
    } catch (error) {
      if (error instanceof StorageError && error.status === 409) {
        throw new ToolError(`${path} was created by someone else just now. Read it, then write again with its version as baseVersion.`);
      }
      explain(error, path);
    }
  }

  async searchFiles(input: { query: string }) {
    const query = input.query.trim().toLowerCase();
    if (!query) throw new ToolError('Search for part of a file or folder name.');
    const { nodes } = await this.storage.tree().catch((error) => explain(error, '/'));
    const matches = nodes.filter((n) => n.name.toLowerCase().includes(query)).sort(byPath);
    return { query: input.query, matches: matches.slice(0, MAX_MATCHES).map(entry), truncated: matches.length > MAX_MATCHES };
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
    const node = await this.file(path);
    const restored = await this.storage.restore(node.id, input.version).catch((error) => explain(error, path));
    return { path: restored.node.path, version: restored.version.version, restoredFrom: input.version };
  }

  private async file(path: string): Promise<StorageNode> {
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
