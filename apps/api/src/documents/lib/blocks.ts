// The blocks a document is read into and written from: headings, paragraphs, lists, tables,
// code, quotes and rules, with simple inline marks. read_document writes them as Markdown,
// search as plain text, and convert_document makes .docx, .pdf and .pptx files from them
// (contracts/documents.md). Framework-free.

export interface Inline {
  text: string;
  bold?: boolean;
  italic?: boolean;
  strike?: boolean;
  code?: boolean;
  /** An http(s) or mailto address. */
  link?: string;
}

export interface ListItem {
  inlines: Inline[];
  /** 0 for the outermost list. */
  level: number;
  ordered: boolean;
}

export type Block =
  | { type: 'heading'; level: number; inlines: Inline[] }
  | { type: 'paragraph'; inlines: Inline[] }
  | { type: 'list'; items: ListItem[] }
  /** Cells as text; the first row is the header when `header` is set. */
  | { type: 'table'; rows: string[][]; header: boolean }
  | { type: 'code'; text: string }
  | { type: 'quote'; blocks: Block[] }
  | { type: 'rule' };

export const plain = (text: string): Inline[] => [{ text }];

export function inlineText(inlines: readonly Inline[]): string {
  return inlines.map((inline) => inline.text).join('');
}

/** A link address the files may carry: http(s) and mailto only. */
export function safeLink(href: string | undefined | null): string | undefined {
  if (!href) return undefined;
  const trimmed = href.trim();
  return /^(https?:\/\/|mailto:)[^\s<>"]+$/i.test(trimmed) && trimmed.length <= 2048 ? trimmed : undefined;
}

/** One table cell as Markdown: on one line, with `|` escaped. */
export const markdownCell = (text: string) => text.replace(/\s*[\r\n]+\s*/g, ' ').replace(/\|/g, '\\|').trim();

/** A Markdown table: the first row as the header, or an empty header when there is none. */
export function markdownTable(rows: readonly (readonly string[])[], header: boolean): string {
  const width = Math.max(1, ...rows.map((row) => row.length));
  const line = (row: readonly string[]) => `| ${Array.from({ length: width }, (_, i) => markdownCell(row[i] ?? '')).join(' | ')} |`;
  const head = header && rows.length ? rows[0]! : Array.from({ length: width }, () => '');
  const body = header ? rows.slice(1) : rows;
  return [line(head), `|${Array.from({ length: width }, () => '---').join('|')}|`, ...body.map(line)].join('\n');
}

/** A block as read_document shows it. Inline marks are kept as Markdown marks. */
export function blockMarkdown(block: Block): string {
  switch (block.type) {
    case 'heading':
      return `${'#'.repeat(Math.min(Math.max(block.level, 1), 6))} ${inlineMarkdown(block.inlines)}`;
    case 'paragraph':
      return inlineMarkdown(block.inlines);
    case 'list': {
      const counters: number[] = [];
      const kinds: boolean[] = [];
      return block.items
        .map((item) => {
          counters.length = item.level + 1;
          // A level that turns from bullets to numbers (or back) counts again from 1.
          if (kinds[item.level] !== item.ordered) counters[item.level] = 0;
          kinds.length = item.level + 1;
          kinds[item.level] = item.ordered;
          counters[item.level] = (counters[item.level] ?? 0) + 1;
          const marker = item.ordered ? `${counters[item.level]}.` : '-';
          return `${'  '.repeat(item.level)}${marker} ${inlineMarkdown(item.inlines)}`;
        })
        .join('\n');
    }
    case 'table':
      return markdownTable(block.rows, block.header);
    case 'code':
      return `\`\`\`\n${block.text}\n\`\`\``;
    case 'quote':
      return block.blocks
        .map(blockMarkdown)
        .join('\n\n')
        .split('\n')
        .map((line) => (line ? `> ${line}` : '>'))
        .join('\n');
    case 'rule':
      return '---';
  }
}

function inlineMarkdown(inlines: readonly Inline[]): string {
  return inlines
    .map((inline) => {
      let text = inline.text;
      if (!text) return '';
      if (inline.code) text = `\`${text}\``;
      if (inline.bold) text = `**${text}**`;
      if (inline.italic) text = `*${text}*`;
      if (inline.strike) text = `~~${text}~~`;
      if (inline.link) text = `[${text}](${inline.link})`;
      return text;
    })
    .join('');
}

/** A block as search indexes it: its words, a table's cells separated by spaces. */
export function blockPlainText(block: Block): string {
  switch (block.type) {
    case 'heading':
    case 'paragraph':
      return inlineText(block.inlines);
    case 'list':
      return block.items.map((item) => inlineText(item.inlines)).join('\n');
    case 'table':
      return block.rows.map((row) => row.filter(Boolean).join(' ')).join('\n');
    case 'code':
      return block.text;
    case 'quote':
      return block.blocks.map(blockPlainText).join('\n');
    case 'rule':
      return '';
  }
}

/**
 * Text kept within a number of characters. `add` keeps a whole piece or nothing; `addCut` keeps
 * as much of one as fits, cut at a line's end where one is near.
 */
export class TextBudget {
  private readonly parts: string[] = [];
  private used = 0;
  /** Something didn't fit. */
  cut = false;

  readonly limit: number;

  // No parameter properties in this folder: the workers' tests run it with Node's type stripping.
  constructor(limit: number) {
    this.limit = limit;
  }

  get length(): number {
    return this.used;
  }

  get empty(): boolean {
    return this.parts.length === 0;
  }

  /** Keeps `text` (with a blank line before it) when it fits whole. */
  add(text: string): boolean {
    const cost = text.length + (this.parts.length ? 2 : 0);
    if (this.used + cost > this.limit) {
      this.cut = true;
      return false;
    }
    this.parts.push(text);
    this.used += cost;
    return true;
  }

  /** Keeps the start of `text` that fits, and returns how many characters were kept. */
  addCut(text: string): number {
    const room = this.limit - this.used - (this.parts.length ? 2 : 0);
    if (room <= 0) {
      this.cut = true;
      return 0;
    }
    if (text.length <= room) {
      this.add(text);
      return text.length;
    }
    let end = room;
    const newline = text.lastIndexOf('\n', room);
    if (newline > room * 0.8) end = newline;
    // Never between the two halves of a character.
    const code = text.charCodeAt(end - 1);
    if (code >= 0xd800 && code <= 0xdbff) end--;
    this.parts.push(text.slice(0, end));
    this.used += end + (this.parts.length > 1 ? 2 : 0);
    this.cut = true;
    return end;
  }

  text(): string {
    return this.parts.join('\n\n');
  }
}

/**
 * Pages, slides or rows asked for, such as "3", "2-5" or "1,4-6", as sorted numbers from 1 to
 * `max`, at most `cap` of them. Null for text that isn't a list of numbers and ranges.
 */
export function parseRanges(input: string, max: number): number[] | null {
  const numbers = new Set<number>();
  for (const part of input.split(',')) {
    const match = /^\s*(\d{1,7})\s*(?:[-–]\s*(\d{1,7})?\s*)?$/.exec(part);
    if (!match) return null;
    const from = Number(match[1]);
    const dash = part.includes('-') || part.includes('–');
    const to = match[2] !== undefined ? Number(match[2]) : dash ? max : from;
    if (from < 1 || to < from) return null;
    for (let n = from; n <= Math.min(to, max); n++) {
      numbers.add(n);
      if (numbers.size > 100_000) return null;
    }
  }
  return [...numbers].sort((a, b) => a - b);
}

/** [1, 2, 3, 5, 7, 8] → "1-3, 5, 7-8". */
export function formatRanges(numbers: readonly number[]): string {
  const parts: string[] = [];
  for (let i = 0; i < numbers.length; i++) {
    const start = numbers[i]!;
    let end = start;
    while (i + 1 < numbers.length && numbers[i + 1] === end + 1) end = numbers[++i]!;
    parts.push(start === end ? `${start}` : `${start}-${end}`);
  }
  return parts.join(', ');
}
