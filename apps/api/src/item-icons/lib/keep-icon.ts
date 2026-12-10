// Agents never set icons (contracts/icons-and-design-links.md, "Agents"): when an agent saves a
// task file or project.md whose `icon:` line differs from the version it replaces, the line is
// put back as it was (or dropped, when there was none). Only that line changes. A run's save-back
// does the same, in copy mode and in the workspace view (crates/otterflo-save-rules/src/icon.rs);
// both sides' tests read the cases in crates/otterflo-save-rules/testdata/save-rules.json.
// Framework-free.
import { isProjectFilePath, isTaskPath } from '../../tasks/lib/task-paths.js';

/** The files whose `icon:` line is people's: task files and project.md. */
export const holdsIconLine = (path: string) => isTaskPath(path) || isProjectFilePath(path);

const ICON_LINE = /^icon[ \t]*:(.*)$/;

interface FrontMatterLines {
  lines: string[];
  /** Index of the opening "---" and the closing one. */
  open: number;
  close: number;
}

/** The front matter's lines: between a first line "---" and the next "---". Null without one. */
function frontMatter(text: string): FrontMatterLines | null {
  const lines = text.split('\n');
  const first = (lines[0] ?? '').replace(/^﻿/, '').replace(/\r$/, '');
  if (first !== '---') return null;
  const close = lines.findIndex((line, i) => i > 0 && line.replace(/\r$/, '') === '---');
  return close > 0 ? { lines, open: 0, close } : null;
}

/** A value as written, without spaces around it or matching quotes. */
function bare(value: string): string {
  const trimmed = value.replace(/\r$/, '').trim();
  const quote = trimmed[0];
  return (quote === '"' || quote === "'") && trimmed.length > 1 && trimmed.endsWith(quote) ? trimmed.slice(1, -1).trim() : trimmed;
}

/** The `icon:` line's index and value in the front matter, or null. */
function iconLine(front: FrontMatterLines): { index: number; value: string; line: string } | null {
  for (let i = front.open + 1; i < front.close; i++) {
    const match = ICON_LINE.exec(front.lines[i]!.replace(/\r$/, ''));
    if (match) return { index: i, value: bare(match[1]!), line: front.lines[i]! };
  }
  return null;
}

/**
 * `next` with the `icon:` line of `previous` (null: a new file, which had none). Answers `kept`
 * when the line had to be put back or dropped; otherwise `next` as it is. A file without front
 * matter is left as it is.
 */
export function keepIcon(previous: string | null, next: string): { text: string; kept: boolean } {
  const after = frontMatter(next);
  if (!after) return { text: next, kept: false };
  const before = previous === null ? null : frontMatter(previous);
  const was = before ? iconLine(before) : null;
  const now = iconLine(after);
  if ((was?.value ?? '') === (now?.value ?? '')) return { text: next, kept: false };
  const lines = [...after.lines];
  const eol = lines[after.open]!.endsWith('\r') ? '\r' : '';
  if (was && now) lines[now.index] = was.line.replace(/\r$/, '') + eol;
  else if (was) lines.splice(after.close, 0, was.line.replace(/\r$/, '') + eol);
  else if (now) lines.splice(now.index, 1);
  return { text: lines.join('\n'), kept: true };
}

/** What the agent is told when its icon change was put back. */
export const ICON_KEPT_NOTE = "Icons are set by people in Otterflo, so this file's icon line was kept as it was.";
