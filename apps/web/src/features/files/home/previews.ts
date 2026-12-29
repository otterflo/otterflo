import { fileKind, isSheetKind, type FileKind } from "../file-kinds";

/*
 * What a Jump back in card shows of its file (contracts/product-api.md, "Files Home"): a page's
 * first lines, a sheet's first cells, an image, a design's first artboard; other files their
 * icon. Files too big to read for a glance show their icon too. Plain TypeScript.
 */

export type PreviewKind = "page" | "sheet" | "image" | "design" | "icon";

/** The most a preview reads, by kind. */
const MAX_BYTES: Partial<Record<FileKind, number>> = {
  markdown: 256 * 1024,
  text: 256 * 1024,
  csv: 1024 * 1024,
  tsv: 1024 * 1024,
  xlsx: 2 * 1024 * 1024,
  image: 5 * 1024 * 1024,
};

/**
 * How a card previews a file of this name, type and size; a design is always its first artboard,
 * and a skill its SKILL.md's first lines (`size` is the SKILL.md's).
 */
export function previewKind(file: { name: string; mediaType: string | null; kind: "file" | "design" | "skill" | "memory" }, size: number | null): PreviewKind {
  if (file.kind === "design") return "design";
  const kind = file.kind === "skill" ? "markdown" : fileKind(file.name, file.mediaType);
  const max = MAX_BYTES[kind];
  if (max === undefined || (size !== null && size > max)) return "icon";
  if (kind === "markdown" || kind === "text") return "page";
  if (isSheetKind(kind)) return "sheet";
  return kind === "image" ? "image" : "icon";
}

export interface PageLine {
  kind: "heading" | "text";
  text: string;
}

/**
 * A page's first lines as a glance shows them: headings, and text without its Markdown marks
 * (list bullets, quotes, emphasis, links' addresses, a callout's [!NOTE]) or HTML tags (a `<br>`
 * is a space); a table's rows are their cells, "a · b". Blank lines, code fences and a table's
 * delimiter row are skipped, and so is front matter (a task's or a project's fields, an icon
 * line): it isn't what the page says.
 */
export function pageLines(text: string, max = 12): PageLine[] {
  const lines: PageLine[] = [];
  let fenced = false;
  // Whether the line before was a paragraph's text: a line that goes on with it (Markdown's soft
  // wrap) joins it, so a wrapped paragraph reads as one, as the page shows it.
  let paragraph = false;
  for (const raw of withoutFrontMatter(text).split(/\r?\n/)) {
    const line = raw.trim();
    // Markdown's hard break, `\` or two spaces at the end: the next line starts anew, as on the page.
    const breaks = raw.endsWith("\\") || raw.endsWith("  ");
    const continues = paragraph && line !== "" && !/^(#{1,6}\s|[-*+]\s|\d+[.)]\s|>|\||```|~~~|<)/.test(line);
    paragraph = false;
    if (!continues && lines.length >= max) break;
    if (/^(```|~~~)/.test(line)) {
      fenced = !fenced;
      continue;
    }
    // Rules, and lines that are only a Markdown comment, show nothing at a glance.
    if (!line || fenced || /^(-{3,}|\*{3,}|_{3,})$/.test(line) || (line.startsWith("<!--") && line.endsWith("-->"))) continue;
    if (TABLE_DELIMITER.test(line)) continue;
    const heading = /^#{1,6}\s+(.*)$/.exec(line);
    // A glance shows a few hundred characters of a line at most; a cut keeps the tag removal short.
    const shown = (heading ? heading[1]! : line).slice(0, MAX_GLANCE_LINE);
    const plain = pastKept(tableCells(shown), (words) =>
      withoutTags(words.replace(/<br\s*\/?>/gi, " "))
        .replace(/^>\s?/, "")
        .replace(/^\[![a-z]+\]\s*/i, "")
        .replace(/^([-*+]|\d+[.)])\s+(\[[ xX]\]\s+)?/, "")
        .replace(/!?\[([^\]]*)\]\([^)]*\)/g, "$1")
        .replace(/(\*\*|__|`|~~)/g, "")
        .replace(/(^|\W)[*_]([^*_]+)[*_](?=\W|$)/g, "$1$2")
        .replace(/\s+/g, " ")
        .replace(/\\$/, ""),
    ).trim();
    if (!plain) continue;
    const last = lines[lines.length - 1];
    if (continues && last && last.text.length < MAX_GLANCE_PARAGRAPH) last.text = `${last.text} ${plain}`;
    else if (lines.length >= max) break;
    else lines.push({ kind: heading ? "heading" : "text", text: plain });
    paragraph = !heading && !breaks && !/^([-*+]\s|\d+[.)]\s|>|\|)/.test(line);
  }
  return lines;
}

/**
 * The start of a text file that isn't Markdown, or of code, as its editor shows it: every line on its
 * own, and a `# comment` is no heading. A card has room for nine lines.
 */
export function textStart(text: string, maxLines = 9): string {
  return text
    .slice(0, MAX_GLANCE_LINE)
    .replace(/^\uFEFF?(?:[ \t]*\r?\n)*/, "")
    .split(/\r?\n/, maxLines)
    .join("\n")
    .trimEnd();
}

/**
 * Drops marks from a line without touching what Markdown keeps as it is (`\*` is a star, and code
 * keeps its backslashes): that waits in letters nobody types, and comes back as itself.
 */
function pastKept(line: string, dropMarks: (line: string) => string): string {
  const aside = line.replace(/`[^`]*`|\\([!-/:-@[-`{-~])/g, (all, kept?: string) => (kept ? String.fromCharCode(0xe000 + kept.charCodeAt(0)) : all));
  return dropMarks(aside).replace(/[\ue021-\ue07e]/g, (kept) => String.fromCharCode(kept.charCodeAt(0) - 0xe000));
}

/** Text without HTML tags, removed until none is left: taking one out can join another (`<scr<b>ipt>`). */
function withoutTags(text: string): string {
  let previous: string;
  do {
    previous = text;
    text = text.replace(/<\/?[a-z][^>]*>/gi, "");
  } while (text !== previous);
  return text;
}

/** A wrapped paragraph joins up to about this long: a glance shows a few lines of it at most. */
const MAX_GLANCE_PARAGRAPH = 600;

/** The most of one line a glance reads. */
const MAX_GLANCE_LINE = 2000;

/** A table's delimiter row: `| --- | :-: |`. */
const TABLE_DELIMITER = /^\|?\s*:?-+:?\s*(\|\s*:?-+:?\s*)*\|?$/;

/** A table row's cells, "a · b"; any other line as it is. */
function tableCells(line: string): string {
  if (!line.startsWith("|")) return line;
  return line
    .replace(/^\||(?<!\\)\|$/g, "")
    .split(/(?<!\\)\|/)
    .map((cell) => cell.trim())
    .filter(Boolean)
    .join(" · ");
}

/** The text after a leading `---` front matter block; the text itself when it has none (or it never closes). */
export function withoutFrontMatter(text: string): string {
  const match = /^\uFEFF?---[ \t]*\r?\n[\s\S]*?\r?\n---[ \t]*(\r?\n|$)/.exec(text);
  return match ? text.slice(match[0].length) : text;
}

/** A sheet's top-left corner: its first rows and columns, each row as long as the widest. A card has room for six rows. */
export function sheetCorner(rows: readonly (readonly string[])[], maxRows = 6, maxColumns = 3): string[][] {
  const top = rows.slice(0, maxRows);
  const width = Math.min(maxColumns, Math.max(0, ...top.map((row) => row.length)));
  return top.map((row) => Array.from({ length: width }, (_, index) => row[index] ?? ""));
}
