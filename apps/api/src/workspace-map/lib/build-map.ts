// Builds a workspace's map from the storage tree (contracts/workspace-map.md, "What the map
// holds"): folders in tree order with counts, sizes, last changes, key files and which file is
// each folder's note. The notes' lines are read afterwards (WorkspaceMapCache). Framework-free.
import { isDesignFolder as isDesignFolderNamed } from '@otterflo/design';
import type { Author, StorageNode } from '../../storage/lib/storage.types.js';
import { isTaskPath } from '../../tasks/lib/task-paths.js';
import { type CachedFolder, type CachedMap, emptyCounts, type FileType, type MapActivity, type MapCounts, type MapKeyFile } from './map-types.js';

/** The cache keeps at most this many folders, shallowest first; deeper ones still count in their parents. */
export const MAX_CACHED_FOLDERS = 20_000;
/** Key files kept per folder. The inline map names the first INLINE_KEY_FILES. */
export const MAX_KEY_FILES = 10;
export const INLINE_KEY_FILES = 5;
/** Note files the map reads per workspace, shallowest folders first. */
export const MAX_NOTES = 500;
/** A note file larger than this isn't read. */
export const MAX_NOTE_BYTES = 256 * 1024;
export const NOTE_LINES = 20;
export const NOTE_CHARS = 2_000;
export const NOTE_LINE_CHARS = 200;

/** A folder's note: its AGENTS.md, else its README.md. */
export const NOTE_FILES = ['agents.md', 'readme.md'] as const;
/** Files that say what a folder is, in the order key files list them (lower case). */
const NOTE_AND_AGENT_FILES = ['agents.md', 'claude.md', 'readme.md', 'readme', 'readme.txt'];
const PROJECT_FILE = 'project.md';
const MANIFESTS = [
  'package.json',
  'pnpm-workspace.yaml',
  'cargo.toml',
  'pyproject.toml',
  'requirements.txt',
  'go.mod',
  'gemfile',
  'pom.xml',
  'build.gradle',
  'makefile',
  'dockerfile',
  'docker-compose.yml',
  'compose.yaml',
];
const PRIORITY = new Map([...NOTE_AND_AGENT_FILES, PROJECT_FILE, ...MANIFESTS].map((name, index) => [name, index]));

const IMAGE_EXTENSIONS = new Set(['png', 'jpg', 'jpeg', 'gif', 'webp', 'svg', 'heic', 'heif', 'bmp', 'tif', 'tiff', 'ico', 'avif']);
const MEDIA_EXTENSIONS = new Set(['mp3', 'wav', 'm4a', 'aac', 'flac', 'ogg', 'oga', 'opus', 'mp4', 'm4v', 'mov', 'webm', 'mkv', 'avi']);
const DATA_EXTENSIONS = new Set(['csv', 'tsv', 'json', 'jsonl', 'ndjson', 'xlsx', 'xls', 'ods', 'parquet', 'sql', 'sqlite', 'db', 'yaml', 'yml', 'xml', 'toml']);
const CODE_EXTENSIONS = new Set([
  'ts', 'tsx', 'js', 'jsx', 'mjs', 'cjs', 'py', 'rb', 'go', 'rs', 'java', 'kt', 'kts', 'swift', 'c', 'h', 'cc', 'cpp', 'hpp', 'cs',
  'php', 'sh', 'bash', 'zsh', 'fish', 'ps1', 'lua', 'r', 'scala', 'dart', 'vue', 'svelte', 'css', 'scss', 'sass', 'less', 'html', 'htm',
  'ex', 'exs', 'erl', 'hs', 'ml', 'clj', 'elm', 'zig', 'nim', 'pl', 'gradle', 'tf', 'proto', 'graphql', 'ipynb',
]);
const CODE_NAMES = new Set(['makefile', 'dockerfile', 'rakefile', 'gemfile', 'procfile', 'justfile']);
const DOCUMENT_EXTENSIONS = new Set(['md', 'markdown', 'mdx', 'txt', 'text', 'pdf', 'doc', 'docx', 'odt', 'rtf', 'ppt', 'pptx', 'key', 'pages', 'odp', 'tex', 'rst', 'org', 'adoc', 'epub']);

const lower = (value: string) => value.toLowerCase();
const extensionOf = (name: string) => {
  const dot = name.lastIndexOf('.');
  return dot > 0 ? lower(name.slice(dot + 1)) : '';
};

/**
 * Whether a folder is a design (contracts/design.md, "Marked by design.json"): it holds a file
 * named design.json (any case), or it is a legacy `.design` folder. It counts as one design, not as
 * folders and files.
 */
export const isDesignFolder = (name: string, children: readonly StorageNode[] = []) =>
  isDesignFolderNamed(
    name,
    children.filter((child) => child.kind === 'file').map((child) => child.name),
  );

/** The type a file counts as (contracts/workspace-map.md, "Counts"): the first that fits. */
export function fileTypeOf(file: { path: string; name: string; mediaType?: string | null }): FileType {
  if (isTaskPath(file.path)) return 'tasks';
  const media = lower((file.mediaType ?? '').split(';')[0]!.trim());
  const extension = extensionOf(file.name);
  if (media.startsWith('image/') || IMAGE_EXTENSIONS.has(extension)) return 'images';
  if (media.startsWith('audio/') || media.startsWith('video/') || MEDIA_EXTENSIONS.has(extension)) return 'media';
  if (DATA_EXTENSIONS.has(extension)) return 'data';
  if (CODE_EXTENSIONS.has(extension) || CODE_NAMES.has(lower(file.name))) return 'code';
  if (DOCUMENT_EXTENSIONS.has(extension)) return 'documents';
  return 'other';
}

/** Who made a change, as the map shows it. */
export function authorName(author: Author | undefined | null): string {
  if (!author?.name) return 'someone';
  return author.agent?.name ? `${author.agent.name} for ${author.name}` : author.name;
}

/** Storage's order in a folder: by folded name, then name, then id. */
export function byName(a: { name: string; id: string }, b: { name: string; id: string }): number {
  const folded = lower(a.name).localeCompare(lower(b.name), 'en');
  if (folded) return folded;
  if (a.name !== b.name) return a.name < b.name ? -1 : 1;
  return a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
}

const time = (iso: string | undefined | null) => {
  const at = iso ? Date.parse(iso) : Number.NaN;
  return Number.isFinite(at) ? at : 0;
};

function newer(a: MapActivity | null, b: MapActivity | null): MapActivity | null {
  if (!a) return b;
  if (!b) return a;
  return time(b.at) > time(a.at) ? b : a;
}

function addCounts(into: MapCounts, from: MapCounts): void {
  for (const key of Object.keys(into) as Array<keyof MapCounts>) into[key] += from[key];
}

/** Key files of a folder: notes and agent files, project.md, manifests, then the newest others. */
export function keyFilesOf(files: readonly StorageNode[], max = MAX_KEY_FILES): MapKeyFile[] {
  const ranked = [...files].sort((a, b) => {
    const pa = PRIORITY.get(lower(a.name)) ?? Number.MAX_SAFE_INTEGER;
    const pb = PRIORITY.get(lower(b.name)) ?? Number.MAX_SAFE_INTEGER;
    if (pa !== pb) return pa - pb;
    const recent = time(b.updatedAt) - time(a.updatedAt);
    return recent || byName(a, b);
  });
  return ranked.slice(0, max).map((file) => ({ name: file.name, size: file.size ?? null, updatedAt: file.updatedAt }));
}

/** The file that is a folder's note: its AGENTS.md, else its README.md. */
export function noteFileOf(files: readonly StorageNode[]): StorageNode | null {
  for (const wanted of NOTE_FILES) {
    const found = files.filter((file) => lower(file.name) === wanted).sort(byName)[0];
    if (found) return found;
  }
  return null;
}

/**
 * The lines a folder note shows: YAML front matter, HTML comments and blank lines skipped, and a
 * heading that only repeats the folder's name (`folderName`), each line trimmed and cut, at most
 * `maxLines` lines and about `maxChars` characters in all.
 */
export function noteLines(text: string, maxLines = NOTE_LINES, maxChars = NOTE_CHARS, folderName?: string): string[] {
  let body = text.replace(/^﻿/, '').replace(/\r\n?/g, '\n');
  const lines = body.split('\n');
  if (lines[0]?.trim() === '---') {
    const end = lines.findIndex((line, index) => index > 0 && (line.trim() === '---' || line.trim() === '...'));
    if (end > 0) body = lines.slice(end + 1).join('\n');
  }
  body = body.replace(/<!--[\s\S]*?(-->|$)/g, '');
  const out: string[] = [];
  let chars = 0;
  for (const raw of body.split('\n')) {
    const line = raw.trim();
    if (!line) continue;
    if (folderName && /^#+\s/.test(line) && line.replace(/^#+\s+/, '').trim().toLowerCase() === folderName.toLowerCase()) continue;
    const points = [...line];
    const cut = points.length > NOTE_LINE_CHARS ? `${points.slice(0, NOTE_LINE_CHARS - 1).join('')}…` : line;
    if (out.length >= maxLines || (out.length > 0 && chars + cut.length > maxChars)) break;
    out.push(cut);
    chars += cut.length;
  }
  return out;
}

/** Which folders' notes to read: the shallowest first, at most `max`. */
export function noteTargets(map: CachedMap, max = MAX_NOTES): CachedFolder[] {
  return Object.values(map.folders)
    .filter((folder) => folder.note)
    .sort((a, b) => a.depth - b.depth || a.path.localeCompare(b.path, 'en'))
    .slice(0, max);
}

interface Built {
  folder: CachedFolder | null;
  counts: MapCounts;
  size: number;
  activity: MapActivity | null;
}

/**
 * The map of a workspace's tree (live nodes, as `GET /v1/tree` lists them). Notes are named
 * (`note` with empty `lines`), not read: WorkspaceMapCache reads them. Nodes whose parent isn't in
 * the tree are left out.
 */
export function buildMap(input: { workspaceId: string; cursor: string; nodes: readonly StorageNode[]; builtAt?: Date; maxFolders?: number }): CachedMap {
  const byParent = new Map<string, StorageNode[]>();
  const roots: StorageNode[] = [];
  for (const node of input.nodes) {
    if (node.parentId === null) {
      if (node.kind === 'folder') roots.push(node);
      continue;
    }
    const siblings = byParent.get(node.parentId);
    if (siblings) siblings.push(node);
    else byParent.set(node.parentId, [node]);
  }
  roots.sort(byName);
  const folders: Record<string, CachedFolder> = {};

  // Post-order: a folder's totals are its files' and its folders' totals.
  const walk = (node: StorageNode, depth: number, inDesign: boolean): Built => {
    const children = (byParent.get(node.id) ?? []).sort(byName);
    const counts = emptyCounts();
    let size = 0;
    let activity: MapActivity | null = null;
    const files: StorageNode[] = [];
    const childIds: string[] = [];
    const design = inDesign || (depth > 1 && isDesignFolder(node.name, children));
    for (const child of children) {
      activity = newer(activity, { at: child.updatedAt, by: authorName(child.updatedBy) });
      if (child.kind === 'file') {
        size += child.size ?? 0;
        files.push(child);
        if (!design) {
          counts.files += 1;
          counts[fileTypeOf(child)] += 1;
        }
        continue;
      }
      const built = walk(child, depth + 1, design);
      size += built.size;
      activity = newer(activity, built.activity);
      if (design) continue;
      addCounts(counts, built.counts);
      if (built.folder) {
        counts.folders += 1;
        childIds.push(built.folder.id);
      } else {
        counts.designs += 1;
      }
    }
    if (design) return { folder: null, counts, size, activity };
    const note = noteFileOf(files);
    const folder: CachedFolder = {
      id: node.id,
      parentId: node.parentId,
      rootId: node.rootId,
      name: node.name,
      path: node.path,
      depth,
      project: depth > 1 && files.some((file) => lower(file.name) === PROJECT_FILE),
      counts,
      size,
      lastActivity: activity,
      note: note ? { file: note.name, nodeId: note.id, version: note.version ?? null, lines: [] } : null,
      keyFiles: keyFilesOf(files),
      children: childIds,
    };
    folders[folder.id] = folder;
    return { folder, counts, size, activity };
  };
  for (const root of roots) walk(root, 1, false);

  // Keep the shallowest folders up to the limit, so every kept folder's parent is kept too.
  const max = input.maxFolders ?? MAX_CACHED_FOLDERS;
  const total = Object.keys(folders).length;
  if (total > max) {
    const kept = new Set<string>();
    let level = roots.map((root) => root.id).filter((id) => folders[id]);
    while (level.length && kept.size < max) {
      const next: string[] = [];
      for (const id of level) {
        if (kept.size >= max) break;
        kept.add(id);
        next.push(...folders[id]!.children);
      }
      level = next;
    }
    for (const id of Object.keys(folders)) if (!kept.has(id)) delete folders[id];
    for (const folder of Object.values(folders)) folder.children = folder.children.filter((id) => kept.has(id));
  }
  return {
    format: 1,
    workspaceId: input.workspaceId,
    cursor: input.cursor,
    builtAt: (input.builtAt ?? new Date()).toISOString(),
    roots: roots.map((root) => root.id).filter((id) => folders[id]),
    folders,
    omittedFolders: total - Object.keys(folders).length,
  };
}
