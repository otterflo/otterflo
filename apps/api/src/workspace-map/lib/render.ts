// The inline map: Markdown for a run's context and the workspace_map tool, at most about 2,000
// tokens (contracts/workspace-map.md, "The inline map"). Top levels first; what doesn't fit is
// summarized under its parent. Framework-free.
import { INLINE_KEY_FILES } from './build-map.js';
import { FILE_TYPES, type MapCounts } from './map-types.js';
import { type MapView, TOP, type ViewFolder } from './view.js';

/** About 2,000 tokens, at about 4 characters a token. */
export const INLINE_MAP_CHARS = 8_000;
/** Note lines the inline map shows per folder. */
export const INLINE_NOTE_LINES = 3;
const MAX_DEPTH = 10;

export interface RenderOptions {
  /** The paragraph under the title: who the map is for, and as of when. */
  intro: string[];
  /** Levels below the start to show; as deep as the size cap allows when left out. */
  depth?: number;
  maxChars?: number;
}

const plural = (n: number, one: string, many = `${one}s`) => `${n.toLocaleString('en-US')} ${n === 1 ? one : many}`;

/** "42 files (30 documents, 8 images, 4 data), 3 folders, 2 designs", or "empty". */
export function countsText(counts: MapCounts): string {
  const parts: string[] = [];
  if (counts.files) {
    const types = FILE_TYPES.filter((type) => counts[type] > 0).map((type) => {
      const n = counts[type];
      if (type === 'data' || type === 'code' || type === 'media' || type === 'other') return `${n.toLocaleString('en-US')} ${type}`;
      return plural(n, type.slice(0, -1), type);
    });
    parts.push(`${plural(counts.files, 'file')} (${types.join(', ')})`);
  }
  if (counts.folders) parts.push(plural(counts.folders, 'folder'));
  if (counts.designs) parts.push(plural(counts.designs, 'design'));
  return parts.length ? parts.join(', ') : 'empty';
}

/** 1.2 MB, 300 KB, 12 B. */
export function sizeText(bytes: number): string {
  const units = ['B', 'KB', 'MB', 'GB', 'TB'];
  let value = bytes;
  let unit = 0;
  while (value >= 1024 && unit < units.length - 1) {
    value /= 1024;
    unit++;
  }
  if (unit === 0) return `${bytes} B`;
  return `${value < 10 ? value.toFixed(1).replace(/\.0$/, '') : Math.round(value)} ${units[unit]}`;
}

const day = (iso: string) => iso.slice(0, 10);

/** One line for a folder: its path, what it is, what is in it, and when it last changed. */
function headerLine(view: MapView, folder: Exclude<ViewFolder, typeof TOP>, indent: string): string {
  const parts = [`${indent}- ${folder.path}/`];
  const team = view.team(folder);
  if (folder.depth === 1 && team) parts.push(`team ${team.name} (${team.key})`);
  const repo = view.repo(folder);
  if (repo) {
    parts.push(`repo ${repo.repo}${repo.defaultBranch ? ` (${repo.defaultBranch})` : ''}`);
    if (repo.languages?.length) parts.push(repo.languages.slice(0, 3).join(', '));
    if (repo.build) parts.push(`build: ${repo.build}`);
    if (repo.test) parts.push(`test: ${repo.test}`);
  }
  if (folder.project) parts.push('project');
  parts.push(countsText(folder.counts));
  if (folder.size) parts.push(sizeText(folder.size));
  if (folder.lastActivity) parts.push(`changed ${day(folder.lastActivity.at)}`);
  return parts.join(' · ');
}

/** A folder's lines: its header, then its note, key files and databases. */
function blockLines(view: MapView, folder: Exclude<ViewFolder, typeof TOP>, indent: string, full: boolean): string[] {
  const lines = [headerLine(view, folder, indent)];
  if (!full) return lines;
  const inner = `${indent}  `;
  // A repo folder: its summary, and its README's first lines as its note (contracts/workspace-map.md, "Repository folders").
  const summary = view.repo(folder)?.summary;
  if (summary) lines.push(`${inner}summary: ${summary}`);
  const own = folder.note ?? view.readme(folder);
  const note = own?.lines.slice(0, INLINE_NOTE_LINES) ?? [];
  note.forEach((line, index) => lines.push(`${inner}> ${line}${index === note.length - 1 ? ` (${own!.file})` : ''}`));
  const keyFiles = folder.keyFiles.slice(0, INLINE_KEY_FILES).map((file) => file.name);
  if (keyFiles.length) lines.push(`${inner}key files: ${keyFiles.join(', ')}`);
  const databases = view.databases(folder).map((db) => {
    const state = db.status === 'ready' || db.status === 'warning' ? '' : `, ${db.status}`;
    return `${db.name} (${db.kind}, ${plural(db.tables, 'table')}${state})`;
  });
  if (databases.length) lines.push(`${inner}databases: ${databases.join(', ')}`);
  return lines;
}

function summaryLine(indent: string, folders: number, files: number): string {
  return `${indent}- … ${plural(folders, 'more folder')} (${plural(files, 'file')})`;
}

const cost = (lines: readonly string[]) => lines.reduce((sum, line) => sum + line.length + 1, 0);

/**
 * The inline map of `start` ("/" or a folder) in one reader's view: its own line, then its
 * folders a level at a time while they fit in `maxChars`, each with its note, key files and
 * databases if there is room, else its first line only. What is left out, by the size cap or by
 * `depth`, is one "… N more folders" line under its parent. Written in tree order.
 */
export function renderMap(view: MapView, start: ViewFolder, options: RenderOptions): string {
  const maxChars = options.maxChars ?? INLINE_MAP_CHARS;
  const depthLimit = Math.min(options.depth ?? MAX_DEPTH, MAX_DEPTH);
  const head = ['# Workspace map', '', options.intro.join(' '), ''];
  const top = view.top();
  const startLines =
    start === TOP
      ? view.roots().length
        ? [`Everything here: ${[countsText(top.counts), top.size ? sizeText(top.size) : null, top.lastActivity ? `changed ${day(top.lastActivity.at)}` : null].filter(Boolean).join(' · ')}`, '']
        : ['No folders here that you can open.']
      : blockLines(view, start, '', true);
  // The start's folders are at the first level of the list: the team folders at "/".
  const base = start === TOP ? 1 : start.depth;
  const indentOf = (folder: Exclude<ViewFolder, typeof TOP>) => '  '.repeat(Math.max(0, folder.depth - base));
  const omitted = view.map.omittedFolders > 0 ? ['', 'Some deep folders are left out of this map; list_files shows every file and folder.'] : [];
  let remaining = maxChars - cost(head) - cost(startLines) - cost(omitted);

  const blocks = new Map<string, string[]>();
  /** The longest summary line a folder could need under it: room kept for it as it is shown. */
  const reserve = (folder: Exclude<ViewFolder, typeof TOP>) => {
    const children = view.children(folder);
    if (!children.length) return 0;
    const files = children.reduce((sum, child) => sum + child.counts.files, 0);
    return cost([summaryLine(`${indentOf(folder)}  `, children.length, files)]);
  };
  // The start's own summary line, if its folders don't all fit.
  if (start !== TOP) remaining -= reserve(start);
  else if (view.roots().length) remaining -= cost([summaryLine('', view.roots().length, top.counts.files)]);

  let level = view.children(start);
  for (let depth = 1; level.length && depth <= depthLimit && remaining > 0; depth++) {
    const full = level.map((folder) => blockLines(view, folder, indentOf(folder), true));
    const short = level.map((folder) => blockLines(view, folder, indentOf(folder), false));
    const reserved = level.map(reserve);
    const shortCost = short.reduce((sum, lines, i) => sum + cost(lines) + reserved[i]!, 0);
    const shown: typeof level = [];
    if (shortCost <= remaining) {
      // Every folder of the level fits on one line: give as many as fit their whole block, in order.
      remaining -= shortCost;
      level.forEach((folder, i) => {
        const extra = cost(full[i]!) - cost(short[i]!);
        const useFull = extra <= remaining;
        if (useFull) remaining -= extra;
        blocks.set(folder.id, useFull ? full[i]! : short[i]!);
        shown.push(folder);
      });
    } else {
      // As many first lines as fit, in order; then nothing deeper.
      for (const [i, folder] of level.entries()) {
        const needed = cost(short[i]!) + reserved[i]!;
        if (needed > remaining) break;
        remaining -= needed;
        blocks.set(folder.id, short[i]!);
        shown.push(folder);
      }
      level = [];
      break;
    }
    level = shown.flatMap((folder) => view.children(folder));
  }

  const out = [...head, ...startLines];
  const write = (parent: ViewFolder, indent: string) => {
    const children = view.children(parent);
    const hidden = children.filter((child) => !blocks.has(child.id));
    for (const child of children) {
      const lines = blocks.get(child.id);
      if (!lines) continue;
      out.push(...lines);
      write(child, `${indentOf(child)}  `);
    }
    if (hidden.length) out.push(summaryLine(indent, hidden.length, hidden.reduce((sum, child) => sum + child.counts.files, 0)));
  };
  write(start, start === TOP ? '' : '  ');
  out.push(...omitted);
  return out.join('\n').replace(/\n+$/, '') + '\n';
}
