import { formatDelimited } from "@/features/files/delimited";
import { clockTime } from "@/lib/time";
import type { PluginRecord, RecordRow, RecordSet, SingleRecord } from "./record-parse";

/*
 * What Save writes: a record as a Markdown page, or a set of records as a CSV sheet (the
 * workspace's own table format, which Files opens in its sheet editor). Plain functions, so the
 * tests need no DOM. The text the plugin and the agent gave is data: single-line values are
 * escaped so they can't become links, headings or tables in the page; a record's body is
 * Markdown already and goes in as it is (the app's renderer shows it safely).
 */

/** Characters that mean something in a Markdown line. */
const INLINE_SPECIALS = /[\\`*_[\]<>#|~!]/g;

/** One line of untrusted text, safe inside a Markdown paragraph, list item or heading. */
export function escapeInline(text: string): string {
  return text.replace(/\s+/g, " ").trim().replace(INLINE_SPECIALS, (char) => `\\${char}`);
}

/** A URL (already http(s)) as a Markdown link destination: parentheses and spaces encoded. */
function destination(url: string): string {
  return url.replace(/\(/g, "%28").replace(/\)/g, "%29").replace(/ /g, "%20");
}

const link = (text: string, url: string) => `[${escapeInline(text)}](${destination(url)})`;

/** "Dec 14, 2026, 9:12 AM" for an ISO time, "Dec 14, 2026" for a day; other words as they are. */
export function dateWords(when: string): string {
  const day = /^\d{4}-\d{2}-\d{2}$/.test(when);
  if (!day && !/^\d{4}-\d{2}-\d{2}T/.test(when)) return when;
  const date = new Date(day ? `${when}T00:00` : when);
  if (Number.isNaN(date.getTime())) return when;
  const words = date.toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" });
  return day ? words : `${words}, ${clockTime(when)}`;
}

/** The source line: where it came from, its link, and when it was saved from the chat. */
function sourceLine(record: PluginRecord, savedAt: Date): string {
  const parts = [`From **${escapeInline(record.source.plugin)}**`];
  if (record.source.account) parts.push(escapeInline(record.source.account));
  if (record.source.url) parts.push(link(`Open in ${record.source.plugin}`, record.source.url));
  parts.push(`saved from a chat ${dateWords(savedAt.toISOString())}`);
  return parts.join(" · ");
}

/**
 * A record as a Markdown page: its title, where it came from, its facts as a list, the body,
 * the attachments as links and the agent's note.
 */
export function recordMarkdown(record: SingleRecord, savedAt: Date): string {
  const blocks: string[] = [`# ${escapeInline(record.title)}`, sourceLine(record, savedAt)];
  const facts: string[] = [];
  if (record.subtitle) facts.push(`- ${escapeInline(record.subtitle)}`);
  if (record.person && record.person.name !== record.subtitle) facts.push(`- **Person:** ${escapeInline(record.person.name)}`);
  if (record.when) facts.push(`- **Date:** ${escapeInline(dateWords(record.when))}`);
  if (record.amount) facts.push(`- **Amount:** ${escapeInline(record.amount)}`);
  for (const field of record.fields) facts.push(`- **${escapeInline(field.label)}:** ${escapeInline(field.value)}`);
  if (facts.length) blocks.push(facts.join("\n"));
  if (record.meta) blocks.push(escapeInline(record.meta));
  if (record.body) blocks.push(record.body);
  if (record.attachments.length) {
    const items = record.attachments.map((file) => {
      const name = file.url ? link(file.name, file.url) : escapeInline(file.name);
      return `- ${name}${file.size ? ` · ${escapeInline(file.size)}` : ""}`;
    });
    blocks.push(["## Attachments", ...items].join("\n"));
  }
  if (record.note) blocks.push(`> ${escapeInline(record.note)}`);
  return `${blocks.join("\n\n")}\n`;
}

/** A cell a spreadsheet would read as a formula (`=`, `+`, `@`, or `-` before a non-number) starts with a quote mark instead. */
export function safeCell(text: string): string {
  return /^[=+@\t\r]/.test(text) || /^-(?![\d.])/.test(text) ? `'${text}` : text;
}

/** A set of records as CSV: the columns, then "Details" and "Link" when any row has them. */
export function recordsCsv(set: RecordSet): string {
  const details = set.rows.some((row) => row.body);
  const links = set.rows.some((row) => row.url);
  const header = [...set.columns, ...(details ? ["Details"] : []), ...(links ? ["Link"] : [])];
  const rows = set.rows.map((row) => [...row.cells, ...(details ? [row.body ?? ""] : []), ...(links ? [row.url ?? ""] : [])]);
  return `${formatDelimited([header, ...rows].map((cells) => cells.map(safeCell)))}\n`;
}

/** A task for one row: its first two cells as the title ("#142 Ceiling height…"), every cell, its text and link as the description. */
export function rowTask(set: RecordSet, row: RecordRow, savedAt: Date): { title: string; description: string } {
  const named = row.cells.filter(Boolean);
  const title = (named.slice(0, 2).join(" ") || set.title).slice(0, 200);
  const facts = set.columns.map((column, index) => (row.cells[index] ? `- **${escapeInline(column || `Column ${index + 1}`)}:** ${escapeInline(row.cells[index]!)}` : null)).filter(Boolean);
  const blocks = [sourceLine(set, savedAt), facts.join("\n")];
  if (row.body) blocks.push(row.body);
  if (row.url) blocks.push(link(`Open in ${set.source.plugin}`, row.url));
  return { title, description: blocks.filter(Boolean).join("\n\n") };
}

/** A task for one record: its title, and its page (without the heading) as the description. */
export function recordTask(record: SingleRecord, savedAt: Date): { title: string; description: string } {
  const page = recordMarkdown(record, savedAt);
  return { title: record.title, description: page.slice(page.indexOf("\n\n") + 2).trim() };
}

/**
 * A file name from a title: lowercase words joined by hyphens, at most 60 characters, cut at a
 * word; "record" when nothing is left. `renewal-terms-for-next-year.md`.
 */
export function fileName(title: string, extension: "md" | "csv"): string {
  const words = title
    .normalize("NFKD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
  let stem = words;
  if (stem.length > 60) {
    stem = stem.slice(0, 60);
    const cut = stem.lastIndexOf("-");
    if (cut > 20) stem = stem.slice(0, cut);
  }
  return `${stem || "record"}.${extension}`;
}
