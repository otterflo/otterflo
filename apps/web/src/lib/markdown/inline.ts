/*
 * Inline Markdown for short texts agents write and people read in a line or a few: a run's
 * summary (features/runs/summary-text.tsx). Only what sits inside a line is read: links
 * (`[words](address)`, `<https://…>` and bare web addresses), bold, italic, strikethrough and
 * code. Block syntax (headings, lists, quotes) stays as written, and so does every line break.
 * Raw HTML is words. Plain functions, so the tests need no DOM.
 */

export type InlinePart =
  | { kind: "text"; text: string }
  | { kind: "code"; text: string }
  | { kind: "strong" | "em" | "del"; children: InlinePart[] }
  /** `href` as written; where it may lead is the caller's call (lib/markdown/urls.ts, `linkTarget`). */
  | { kind: "link"; href: string; children: InlinePart[] };

/** A line longer than this is words as written: nobody writes a summary line that long by hand. */
const MAX_LINE = 4000;
/** Emphasis inside emphasis this deep is words as written. */
const MAX_DEPTH = 6;

/** The parts of a text, line by line: emphasis and links never span lines. */
export function inlineMarkdown(text: string): InlinePart[] {
  const parts: InlinePart[] = [];
  text.split("\n").forEach((line, index) => {
    if (index > 0) append(parts, { kind: "text", text: "\n" });
    const lineParts = line.length > MAX_LINE ? [{ kind: "text" as const, text: line }] : parseInline(line, true, 0);
    for (const part of lineParts) append(parts, part);
  });
  return parts;
}

/** The words alone, without the markup: for a system notification, which shows plain text. */
export function inlinePlainText(text: string): string {
  return plain(inlineMarkdown(text));
}

function plain(parts: readonly InlinePart[]): string {
  return parts.map((part) => (part.kind === "text" || part.kind === "code" ? part.text : plain(part.children))).join("");
}

/** Adds a part, joining it to the text before it when both are text. */
function append(parts: InlinePart[], part: InlinePart): void {
  const last = parts.at(-1);
  if (part.kind === "text") {
    if (!part.text) return;
    if (last?.kind === "text") {
      parts[parts.length - 1] = { kind: "text", text: last.text + part.text };
      return;
    }
  }
  parts.push(part);
}

const ESCAPABLE = /[!"#$%&'()*+,\-./:;<=>?@[\\\]^_`{|}~]/;
const WORD = /[\p{L}\p{N}]/u;
const SPACE = /\s/;
/** A bare web address, as GFM finds them in running text. */
const BARE_URL = /https?:\/\/[^\s<>]+/iy;
/** An autolink: `<https://…>`. */
const AUTOLINK = /<(https?:\/\/[^\s<>]+)>/iy;
/** What a bare address doesn't end with: the sentence's punctuation. */
const TRAILING = /[.,:;!?'"*_~]$/;

function stickyMatch(pattern: RegExp, src: string, at: number): RegExpExecArray | null {
  pattern.lastIndex = at;
  return pattern.exec(src);
}

function parseInline(src: string, links: boolean, depth: number): InlinePart[] {
  const parts: InlinePart[] = [];
  let text = "";
  const flush = () => {
    append(parts, { kind: "text", text });
    text = "";
  };
  let i = 0;
  while (i < src.length) {
    const char = src[i]!;
    // A backslash keeps the punctuation after it as words.
    if (char === "\\" && i + 1 < src.length && ESCAPABLE.test(src[i + 1]!)) {
      text += src[i + 1];
      i += 2;
      continue;
    }
    if (char === "`") {
      const code = codeSpan(src, i);
      if (code) {
        flush();
        parts.push({ kind: "code", text: code.text });
        i = code.end;
      } else {
        // An unclosed run of backticks is words, all of it.
        const run = runLength(src, i, "`");
        text += src.slice(i, i + run);
        i += run;
      }
      continue;
    }
    if (links && char === "<") {
      const auto = stickyMatch(AUTOLINK, src, i);
      if (auto) {
        flush();
        parts.push({ kind: "link", href: auto[1]!, children: [{ kind: "text", text: auto[1]! }] });
        i += auto[0].length;
        continue;
      }
    }
    if (links && (char === "[" || (char === "!" && src[i + 1] === "["))) {
      const link = inlineLink(src, char === "!" ? i + 1 : i);
      if (link) {
        flush();
        // An image is a link to it: nothing loads by itself.
        parts.push({ kind: "link", href: link.href, children: parseInline(link.label, false, depth + 1) });
        i = link.end;
        continue;
      }
    }
    if (links && (char === "h" || char === "H") && (i === 0 || !WORD.test(src[i - 1]!))) {
      const bare = bareUrl(src, i);
      if (bare) {
        flush();
        parts.push({ kind: "link", href: bare, children: [{ kind: "text", text: bare }] });
        i += bare.length;
        continue;
      }
    }
    if (char === "*" || char === "_" || char === "~") {
      const emphasis = depth < MAX_DEPTH ? emphasisAt(src, i, links, depth) : null;
      if (emphasis) {
        text += emphasis.before;
        flush();
        parts.push(emphasis.part);
        i = emphasis.end;
        continue;
      }
      // A run of markers that opens nothing is words.
      const run = runLength(src, i, char);
      text += src.slice(i, i + run);
      i += run;
      continue;
    }
    text += char;
    i += 1;
  }
  flush();
  return parts;
}

function runLength(src: string, at: number, char: string): number {
  let end = at;
  while (src[end] === char) end += 1;
  return end - at;
}

/** A code span at `at`: the text between a run of backticks and the next run of the same length. */
function codeSpan(src: string, at: number): { text: string; end: number } | null {
  const open = runLength(src, at, "`");
  let i = at + open;
  while (i < src.length) {
    if (src[i] !== "`") {
      i += 1;
      continue;
    }
    const run = runLength(src, i, "`");
    if (run === open) {
      let text = src.slice(at + open, i);
      // One space on each side is padding, as in `` `a` ``.
      if (text.length > 2 && text.startsWith(" ") && text.endsWith(" ") && text.trim()) text = text.slice(1, -1);
      return { text, end: i + run };
    }
    i += run;
  }
  return null;
}

/** `[label](destination "title")` at `at` (its `[`): the label, the destination and where it ends. */
function inlineLink(src: string, at: number): { label: string; href: string; end: number } | null {
  const close = labelEnd(src, at);
  if (close === null || src[close + 1] !== "(") return null;
  let i = close + 2;
  while (src[i] === " ") i += 1;
  let href = "";
  if (src[i] === "<") {
    // `<…>` takes spaces: `[plan](</Marketing/Launch plan.md>)`.
    const end = src.indexOf(">", i + 1);
    if (end === -1 || src.slice(i + 1, end).includes("<")) return null;
    href = src.slice(i + 1, end);
    i = end + 1;
  } else {
    let depth = 0;
    while (i < src.length) {
      const char = src[i]!;
      if (char === "\\" && i + 1 < src.length && ESCAPABLE.test(src[i + 1]!)) {
        href += src[i + 1];
        i += 2;
        continue;
      }
      if (SPACE.test(char)) break;
      if (char === "(") depth += 1;
      if (char === ")") {
        if (depth === 0) break;
        depth -= 1;
      }
      href += char;
      i += 1;
    }
  }
  while (src[i] === " ") i += 1;
  // A title, which a line has no room to show.
  const quote = src[i];
  if (quote === '"' || quote === "'" || quote === "(") {
    const end = src.indexOf(quote === "(" ? ")" : quote, i + 1);
    if (end === -1) return null;
    i = end + 1;
    while (src[i] === " ") i += 1;
  }
  if (src[i] !== ")") return null;
  return { label: src.slice(at + 1, close), href, end: i + 1 };
}

/** The `]` that closes the label opened at `at`, past nested brackets, escapes and code; null if none. */
function labelEnd(src: string, at: number): number | null {
  let depth = 0;
  let i = at;
  while (i < src.length) {
    const char = src[i]!;
    if (char === "\\" && i + 1 < src.length) {
      i += 2;
      continue;
    }
    if (char === "`") {
      const code = codeSpan(src, i);
      i = code ? code.end : i + runLength(src, i, "`");
      continue;
    }
    if (char === "[") depth += 1;
    if (char === "]") {
      depth -= 1;
      if (depth === 0) return i;
    }
    i += 1;
  }
  return null;
}

/** A bare web address at `at`, without the sentence's punctuation after it. */
function bareUrl(src: string, at: number): string | null {
  const match = stickyMatch(BARE_URL, src, at);
  if (!match) return null;
  let url = match[0];
  for (;;) {
    if (TRAILING.test(url)) {
      url = url.slice(0, -1);
      continue;
    }
    // A closing parenthesis with no opening one in the address is the sentence's.
    if (url.endsWith(")") && count(url, "(") < count(url, ")")) {
      url = url.slice(0, -1);
      continue;
    }
    break;
  }
  return /^https?:\/\/[^/?#\s]+/i.test(url) ? url : null;
}

const count = (text: string, char: string) => text.split(char).length - 1;

/**
 * Emphasis opening in the run of markers at `at`: `**strong**`, `__strong__`, `*em*`, `_em_`,
 * `***both***` or `~~struck~~`. The longest opener that finds its closer wins; markers of the
 * run it leaves out come first, as words (`**a*` is `*` and an italic `a`). An opener is followed
 * by a non-space and a closer follows one; `_` never opens or closes inside a word, so
 * `q4_plan_v2.md` stays as written.
 */
function emphasisAt(src: string, at: number, links: boolean, depth: number): { before: string; part: InlinePart; end: number } | null {
  const char = src[at]!;
  const run = runLength(src, at, char);
  if (!opens(src, at, run, char)) return null;
  const sizes = char === "~" ? (run === 2 ? [2] : []) : run >= 3 ? [3, 2, 1] : run === 2 ? [2, 1] : [1];
  for (const size of sizes) {
    const start = at + run - size;
    const found = closerOf(src, start, size, char, links);
    if (!found) continue;
    const children = parseInline(src.slice(start + size, found), links, depth + 1);
    const part: InlinePart =
      char === "~"
        ? { kind: "del", children }
        : size === 3
          ? { kind: "strong", children: [{ kind: "em", children }] }
          : { kind: size === 2 ? "strong" : "em", children };
    return { before: src.slice(at, start), part, end: found + size };
  }
  return null;
}

/** Where the emphasis opened by `size` markers at `start` closes, or null. */
function closerOf(src: string, start: number, size: number, char: string, links: boolean): number | null {
  let i = start + size;
  while (i < src.length) {
    const next = src[i]!;
    if (next === "\\" && i + 1 < src.length) {
      i += 2;
      continue;
    }
    if (next === "`") {
      const code = codeSpan(src, i);
      i = code ? code.end : i + runLength(src, i, "`");
      continue;
    }
    if (next === "[" && links) {
      // A link's label is the link's: a closer inside it doesn't count.
      const link = inlineLink(src, i);
      if (link) {
        i = link.end;
        continue;
      }
    }
    if (next === char) {
      const closing = runLength(src, i, char);
      if (closing >= size && i > start + size && closes(src, i, closing, char)) return i;
      i += closing;
      continue;
    }
    i += 1;
  }
  return null;
}

/** Whether the run of markers at `at` can open emphasis, by what stands before and after all of it. */
function opens(src: string, at: number, run: number, char: string): boolean {
  const after = src[at + run];
  if (after === undefined || SPACE.test(after)) return false;
  const before = at > 0 ? src[at - 1]! : " ";
  return char !== "_" || !WORD.test(before);
}

function closes(src: string, at: number, run: number, char: string): boolean {
  const before = src[at - 1];
  if (before === undefined || SPACE.test(before)) return false;
  const after = src[at + run] ?? " ";
  return char !== "_" || !WORD.test(after);
}
