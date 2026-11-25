/*
 * A task file's text, split the way the API reads it (contracts/tasks-api.md, "Files that don't
 * read cleanly"): the front matter, kept byte for byte, and the description after it. The web app
 * never edits YAML values itself except to put a valid status in place of a broken one (W71c's
 * "Pick a status"); every other property changes through the tasks API.
 */

export interface TaskTextParts {
  /** The front matter exactly as in the file, from its first line through its last; "" when there is none. */
  head: string;
  /** Everything after it, exactly as in the file. */
  body: string;
}

const LINES = /[^\n]*\n|[^\n]+$/g;
const KEY_VALUE = /^[ \t]*[A-Za-z_][A-Za-z0-9_-]*[ \t]*:(?:[ \t]|$)/;
const BLANK = /^[ \t]*\r?\n?$/;

const linesOf = (text: string) => text.match(LINES) ?? [];
const bare = (line: string) => line.replace(/^﻿/, "").trimEnd();
const keyOf = (line: string) => /^[ \t]*([A-Za-z_][A-Za-z0-9_-]*)[ \t]*:/.exec(line)?.[1]?.toLowerCase() ?? null;

/**
 * Splits a task file into its front matter and the rest, forgiving the slips the API forgives:
 * a missing closing `---` (the front matter ends at the first blank line, or the first line that
 * isn't `key: value`), and a missing opening one (a run of `key: value` lines at the top with
 * `id:` and either `title:` or `status:`).
 */
export function splitTaskText(text: string): TaskTextParts {
  const lines = linesOf(text);
  if (lines.length === 0) return { head: "", body: text };
  const join = (end: number) => ({ head: lines.slice(0, end).join(""), body: lines.slice(end).join("") });

  if (bare(lines[0]!) === "---") {
    for (let i = 1; i < lines.length; i++) {
      const line = bare(lines[i]!);
      if (line === "---" || line === "...") return join(i + 1);
    }
    let end = 1;
    while (end < lines.length && !BLANK.test(lines[end]!) && KEY_VALUE.test(lines[end]!)) end++;
    return join(end);
  }

  let end = 0;
  while (end < lines.length && KEY_VALUE.test(lines[end]!.replace(/^﻿/, ""))) end++;
  const keys = new Set(lines.slice(0, end).map(keyOf));
  if (end > 0 && keys.has("id") && (keys.has("title") || keys.has("status"))) return join(end);
  return { head: "", body: text };
}

export function joinTaskText(parts: TaskTextParts): string {
  return parts.head + parts.body;
}

/** The description in a body, as the API reads it: without the blank lines before it and the space after it. */
export function descriptionOf(body: string): string {
  return body.replace(/^(?:[ \t]*\r?\n)+/, "").trimEnd();
}

/**
 * The file with a new description: the front matter exactly as it was, and the blank lines and
 * trailing space around the old description kept, so an unchanged description gives back the
 * same bytes.
 */
export function withDescription(text: string, description: string): string {
  const { head, body } = splitTaskText(text);
  const next = description.trimEnd();
  const lead = /^(?:[ \t]*\r?\n)*/.exec(body)![0];
  const rest = body.slice(lead.length);
  const trail = /\s*$/.exec(rest)![0];
  if (rest.slice(0, rest.length - trail.length) === next) return text;
  if (!next) return head;
  if (!rest) {
    // No description before: one blank line after the front matter, a newline at the end.
    if (!head) return `${next}\n`;
    return `${head}${head.endsWith("\n") ? "\n" : "\n\n"}${next}\n`;
  }
  return `${head}${lead}${next}${trail || ""}`;
}

/** The line (0-based, in the whole file) of a front matter key, or -1. */
export function fieldLine(text: string, key: string): number {
  const { head } = splitTaskText(text);
  const lines = linesOf(head);
  const wanted = key.toLowerCase();
  return lines.findIndex((line) => keyOf(line) === wanted);
}

/** How many lines the front matter takes, for moving line numbers from the file to its description. */
export function headLineCount(text: string): number {
  return linesOf(splitTaskText(text).head).length;
}

/**
 * The file with one front matter value set, as `key: value` on its own line: the line it was on
 * is rewritten in place (keeping its indent and line ending), or a new line goes before the
 * closing `---`. A file without front matter is returned as it is.
 */
export function setFieldLine(text: string, key: string, value: string): string {
  const { head, body } = splitTaskText(text);
  if (!head) return text;
  const lines = linesOf(head);
  const wanted = key.toLowerCase();
  const index = lines.findIndex((line) => keyOf(line) === wanted);
  if (index >= 0) {
    const line = lines[index]!;
    const ending = /\r?\n$/.exec(line)?.[0] ?? "";
    const prefix = /^[ \t]*[A-Za-z_][A-Za-z0-9_-]*[ \t]*:/.exec(line)![0];
    lines[index] = `${prefix} ${value}${ending}`;
    return lines.join("") + body;
  }
  const eol = head.includes("\r\n") ? "\r\n" : "\n";
  const last = lines.length - 1;
  const closing = last > 0 && ["---", "..."].includes(bare(lines[last]!));
  const at = closing ? last : lines.length;
  const before = lines.slice(0, at);
  if (before.length && !before[before.length - 1]!.endsWith("\n")) before[before.length - 1] += eol;
  return [...before, `${key}: ${value}${eol}`, ...lines.slice(at)].join("") + body;
}

/** Whether the front matter has a line for `key`. */
export function hasField(text: string, key: string): boolean {
  return fieldLine(text, key) >= 0;
}
