import { columnLetter } from "@/features/files/delimited";
import { changedLines, diffSheet, diffTextHunks } from "@/features/files/diff";

/*
 * The review card's second line (First Light, "File review" and the split views): what an agent
 * changed, in a few words, from the file's version before its changes and its newest one.
 *
 * - A page: its changed passages, then the heading above the first ("1 change · Shipping deadline").
 * - A sheet: its changed cells, then their column, by its header when it has one ("3 changes ·
 *   Column E", "3 changes · Reorder", "4 changes · Columns D and E"), or their rows when they
 *   span more columns than that ("10 changes · Rows 19 and 20").
 * - A design's artboard: its changed layers, then the first one's name ("1 change · Headline").
 * - Any other text: its changed passages, then the first one's line ("2 changes · Line 14").
 * - A file the agent made: "New page", "New sheet", "New task · HC-32".
 *
 * The counts are the Keep bar's (features/files/editor/use-review.ts), so the card and the file
 * agree. Plain functions: ./use-change-line.ts reads the versions.
 */

export interface ChangeSummary {
  /** The agent made the file: there was no version before its changes. */
  created: boolean;
  /** How many changes, at least 1; 0 for a file the agent made. */
  count: number;
  /** Where the first one is, in the file's own words; null when nothing cheap says it. */
  where: string | null;
}

/** What the line calls the file when the agent made it. */
export type ChangeSubject = "page" | "text" | "sheet" | "artboard" | "task";

const NEW: Record<ChangeSubject, string> = { page: "New page", text: "New file", sheet: "New sheet", artboard: "New artboard", task: "New task" };

const created = (where: string | null = null): ChangeSummary => ({ created: true, count: 0, where });

/** "1 change", "3 changes". */
export function changesText(count: number): string {
  return `${count} ${count === 1 ? "change" : "changes"}`;
}

/** "D and E", "B, D and E". */
export function listText(parts: readonly string[]): string {
  if (parts.length <= 1) return parts[0] ?? "";
  return `${parts.slice(0, -1).join(", ")} and ${parts.at(-1)}`;
}

/**
 * The line: "1 change · Shipping deadline", "3 changes", "New page · Hearth & Co. / Holiday drop".
 * `place` says where a new file is (its folder; a task's key, an artboard's name), and stands in
 * for `where` on a task, whose key is what people know it by.
 */
export function changeLine(subject: ChangeSubject, summary: ChangeSummary, place: string | null = null): string {
  if (summary.created) return place ? `${NEW[subject]} · ${place}` : NEW[subject];
  const where = subject === "task" ? place : summary.where;
  const count = changesText(Math.max(summary.count, 1));
  return where ? `${count} · ${where}` : count;
}

// Pages -----------------------------------------------------------------------------------

const HEADING = /^ {0,3}(#{1,6})[ \t]+(.*?)(?:[ \t]+#+)?[ \t]*$/;
const FENCE = /^ {0,3}(`{3,}|~{3,})/;

/** A heading's words without its Markdown: links as their text, no emphasis or code marks. */
export function headingText(markdown: string): string {
  return markdown
    .replace(/!?\[([^\]]*)\]\([^)]*\)/g, "$1")
    .replace(/<[^>]+>/g, "")
    .replace(/(\*\*|__|~~|`)/g, "")
    .replace(/(^|\W)[*_](\S(?:.*?\S)?)[*_](?=\W|$)/g, "$1$2")
    .replace(/\s+/g, " ")
    .trim();
}

/**
 * The nearest heading at or above `line` (1-based) of a Markdown text, as words: none inside code
 * blocks or the front matter. Null when there is none.
 */
export function headingAbove(text: string, line: number): string | null {
  const lines = text.split(/\r?\n/);
  let found: string | null = null;
  let fence: string | null = null;
  let start = 0;
  // Front matter: a first line of `---`, to the next one.
  if (lines[0]?.trim() === "---") {
    const end = lines.findIndex((each, index) => index > 0 && (each.trim() === "---" || each.trim() === "..."));
    if (end > 0) start = end + 1;
  }
  for (let index = start; index < Math.min(line, lines.length); index++) {
    const each = lines[index]!;
    const marker = FENCE.exec(each)?.[1];
    if (marker) {
      if (fence === null) fence = marker[0]!;
      else if (marker[0] === fence) fence = null;
      continue;
    }
    if (fence !== null) continue;
    const heading = HEADING.exec(each);
    if (heading) found = headingText(heading[2]!) || found;
  }
  return found;
}

/**
 * A page's changes: its changed passages, and the heading above the first. A heading that only
 * repeats the page's own name (`title`, its title heading) says nothing more, so it's left out.
 */
export function pageChange(before: string | null, after: string, title: string | null = null): ChangeSummary {
  if (before === null) return created();
  const hunks = diffTextHunks(before, after);
  const heading = hunks[0] ? headingAbove(after, hunks[0].start) : null;
  const same = heading !== null && title !== null && heading.toLowerCase() === title.trim().toLowerCase();
  return { created: false, count: Math.max(hunks.length, 1), where: same ? null : heading };
}

/** Any other text: its changed passages, and the first one's line. */
export function textChange(before: string | null, after: string): ChangeSummary {
  if (before === null) return created();
  const hunks = diffTextHunks(before, after);
  return { created: false, count: Math.max(hunks.length, 1), where: hunks[0] ? `Line ${hunks[0].start}` : null };
}

// Sheets ----------------------------------------------------------------------------------

/** Columns named one by one up to this many; more, and the line names rows. */
const MAX_NAMED = 3;

type Rows = readonly (readonly string[])[];

/**
 * Where a sheet's changed cells are. The table shows the first row as its header (its row 0, with
 * no number), so a column is named by its header when every changed column has one and the header
 * itself didn't change, else by its letter. Rows are numbered as the table numbers them.
 */
export function sheetPlace(cells: ReadonlySet<string>, after: Rows): string | null {
  const at = [...cells].map((cell) => cell.split(":").map(Number) as [number, number]);
  if (!at.length) return null;
  const columns = [...new Set(at.map(([, column]) => column))].sort((a, b) => a - b);
  if (columns.length <= MAX_NAMED) {
    const header = after[0] ?? [];
    const named = at.every(([row]) => row > 0) && columns.every((column) => (header[column] ?? "").trim() !== "");
    if (named) return listText(columns.map((column) => header[column]!.trim()));
    const letters = columns.map(columnLetter);
    return `${letters.length === 1 ? "Column" : "Columns"} ${listText(letters)}`;
  }
  const rows = [...new Set(at.map(([row]) => row))].filter((row) => row > 0).sort((a, b) => a - b);
  if (!rows.length) return "Header row";
  if (rows.length > MAX_NAMED) return `Rows ${rows[0]} to ${rows.at(-1)}`;
  return `${rows.length === 1 ? "Row" : "Rows"} ${listText(rows.map(String))}`;
}

/** A sheet's changes: its changed cells (and rows taken out), and where they are. */
export function sheetChange(before: Rows | null, after: Rows): ChangeSummary {
  if (before === null) return created();
  const changes = diffSheet(before, after);
  return { created: false, count: Math.max(changes.count, 1), where: sheetPlace(changes.cells, after) };
}

// Designs ---------------------------------------------------------------------------------

/*
 * An artboard file is stable HTML (packages/design, serializeArtboard): each layer that holds
 * other layers on its own lines, indented two spaces a level, a text layer on one line, and each
 * layer's `data-oid` and its name (`data-name`, when it has one) on its opening line.
 */

const OID = /\sdata-oid="([^"]*)"/;
const NAME = /\sdata-name="([^"]*)"/;

const indentOf = (line: string) => line.length - line.trimStart().length;
const unescape = (value: string) => value.replace(/&quot;/g, '"').replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&nbsp;/g, " ").replace(/&amp;/g, "&");

/**
 * The layer a line of an artboard belongs to, and the layers around it, nearest first: the
 * layer the line opens, else (text or a closing tag) the layer it sits in, then its parents.
 */
function layersAt(lines: readonly string[], line: number): Array<{ oid: string; name: string | null }> {
  const found: Array<{ oid: string; name: string | null }> = [];
  let index = Math.min(Math.max(line, 1), lines.length) - 1;
  if (index < 0) return found;
  const first = lines[index]!;
  // A closing tag belongs to the layer opened above it at the same indent; any other line that
  // opens no layer, to the one around it.
  let limit = first.trimStart().startsWith("</") ? indentOf(first) + 1 : OID.test(first) ? Infinity : indentOf(first);
  for (; index >= 0; index--) {
    const each = lines[index]!;
    const oid = OID.exec(each)?.[1];
    if (!oid || indentOf(each) >= limit) continue;
    const name = NAME.exec(each)?.[1];
    found.push({ oid, name: name ? unescape(name).trim() || null : null });
    limit = indentOf(each);
  }
  return found;
}

/** The name of the layer at `line` (1-based) of an artboard, else of the nearest named layer around it. */
export function layerAt(html: string, line: number): string | null {
  return layersAt(html.split(/\r?\n/), line).find((layer) => layer.name)?.name ?? null;
}

/** An artboard's name: its root's `data-name`. */
export function artboardName(html: string): string | null {
  const root = html.split(/\r?\n/).find((line) => OID.test(line));
  const name = root ? NAME.exec(root)?.[1] : undefined;
  return name ? unescape(name).trim() || null : null;
}

/** An artboard's changes: the layers whose lines changed, and the first one's name. */
export function artboardChange(before: string | null, after: string): ChangeSummary {
  if (before === null) return created(artboardName(after));
  const hunks = diffTextHunks(before, after);
  const lines = after.split(/\r?\n/);
  const layers = new Set<string>();
  for (const line of changedLines(hunks)) {
    const layer = layersAt(lines, line)[0];
    if (layer) layers.add(layer.oid);
  }
  // A layer taken out leaves no line of its own: it counts once.
  const removals = hunks.filter((hunk) => hunk.lines === 0).length;
  const where = hunks[0] ? layerAt(after, hunks[0].start) : null;
  return { created: false, count: Math.max(layers.size + removals, 1), where };
}
