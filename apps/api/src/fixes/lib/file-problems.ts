// What makes a file read as broken, in the reader's words, for Fix with agent
// (contracts/agent-runs.md, "Fix with agent"). Framework-free.
import { ARTBOARDS_FOLDER, type BrandWarning, MANIFEST_FILE, MAX_MANIFEST_BYTES, type Removal } from '@otterflo/design';
import type { SizeMismatch } from '../../design-review/lib/design-checks.js';
import { isProjectFilePath, isTaskPath, segmentsOf } from '../../tasks/lib/task-paths.js';

/** The kinds of file Fix with agent repairs. */
export type FixKind = 'task' | 'project' | 'design' | 'artboard';

/**
 * The kind of file at `path`, from its path alone: a task file, `project.md`, a design's
 * `design.json`, or an artboard (an `.html` in a design's `artboards/` folder). Whether the folder
 * really is a design is checked against storage. Null for any other file.
 */
export function fixKindOf(path: string): FixKind | null {
  if (isTaskPath(path)) return 'task';
  if (isProjectFilePath(path)) return 'project';
  const segments = segmentsOf(path);
  const name = segments.at(-1) ?? '';
  if (segments.length >= 3 && name.toLowerCase() === MANIFEST_FILE) return 'design';
  if (segments.length >= 4 && segments.at(-2)!.toLowerCase() === ARTBOARDS_FOLDER && /\.html$/i.test(name)) return 'artboard';
  return null;
}

/** The folder that holds `path`, for a file's design: `design.json`'s parent, an artboard's grandparent. */
export function designFolderOf(path: string, kind: 'design' | 'artboard'): string {
  const segments = segmentsOf(path);
  return `/${segments.slice(0, kind === 'design' ? -1 : -2).join('/')}`;
}

/** Why `design.json`'s text won't read, or null when it reads: it must be one JSON object. */
export function manifestProblem(text: string, size = Buffer.byteLength(text)): string | null {
  if (size > MAX_MANIFEST_BYTES) return `${MANIFEST_FILE} is larger than ${MAX_MANIFEST_BYTES / 1024} KB, so Otterflo doesn't read it.`;
  if (!text.trim()) return null;
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch (error) {
    const reason = error instanceof Error ? error.message.replace(/\s+/g, ' ').trim() : '';
    return `${MANIFEST_FILE} isn't valid JSON${reason ? ` (${reason})` : ''}, so Otterflo reads the design as if it had none.`;
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    return `${MANIFEST_FILE} must hold one JSON object, such as {"format": 1, "order": []}.`;
  }
  return null;
}

const REMOVED_SHOWN = 5;

/** One part the cleanup took out, in plain words: "the <script> element", "the onclick attribute". */
function removedLabel(removal: Removal): string {
  switch (removal.what) {
    case 'element':
      return `the <${removal.name}> element`;
    case 'attribute':
      return `the ${removal.name} attribute`;
    case 'style':
      return `the ${removal.name} style`;
    case 'url':
      return `the address ${removal.name}`;
  }
}

/** "a, b and c". */
function listOf(items: string[]): string {
  if (items.length <= 1) return items.join('');
  return `${items.slice(0, -1).join(', ')} and ${items.at(-1)}`;
}

/**
 * Why an artboard reads as broken (contracts/design.md, "What an artboard may hold", and the checks),
 * or null when nothing is wrong: what the cleanup took out, its off-brand colors and fonts, and a
 * preset size it no longer has.
 */
export function artboardProblem(input: { name: string | null; removed: readonly Removal[]; warnings: readonly BrandWarning[]; size: SizeMismatch | null }): string | null {
  const parts: string[] = [];
  if (input.removed.length) {
    const unique = [...new Set(input.removed.map(removedLabel))];
    const shown = unique.slice(0, REMOVED_SHOWN);
    const more = unique.length - shown.length;
    parts.push(`The cleanup took out ${listOf(more > 0 ? [...shown, `${more} more`] : shown)}, which a design can't hold.`);
  }
  if (input.warnings.length) {
    const colors = input.warnings.filter((warning) => warning.kind === 'off-brand-color').map((warning) => warning.value);
    const fonts = input.warnings.filter((warning) => warning.kind === 'off-brand-font').map((warning) => warning.value);
    const off = [
      colors.length ? `${colors.length === 1 ? 'a color' : `${colors.length} colors`} (${listOf([...new Set(colors)].slice(0, REMOVED_SHOWN))})` : null,
      fonts.length ? `${fonts.length === 1 ? 'a font' : `${fonts.length} fonts`} (${listOf([...new Set(fonts)].slice(0, REMOVED_SHOWN))})` : null,
    ].filter((part): part is string => part !== null);
    parts.push(`It uses ${listOf(off)} the brand kit doesn't have.`);
  }
  if (input.size) {
    const { expected, actual, preset } = input.size;
    parts.push(`It is ${actual.width ?? '?'}×${actual.height ?? 'auto'}, but its preset ${preset} is ${expected.width}×${expected.height}.`);
  }
  if (!parts.length) return null;
  return `${input.name ? `The artboard "${input.name}"` : 'This artboard'} doesn't pass its checks. ${parts.join(' ')}`;
}
