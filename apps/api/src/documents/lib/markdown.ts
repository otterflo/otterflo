// Markdown (CommonMark with GitHub's tables, through marked's lexer) into blocks, for
// convert_document. Raw HTML is dropped and images become their alt text
// (contracts/documents.md, "convert_document"). Framework-free.
import { Lexer, type Token, type Tokens } from 'marked';
import { type Block, type Inline, inlineText, type ListItem, safeLink } from './blocks.js';

const NAMED: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ', copy: '©', reg: '®', trade: '™', hellip: '…', mdash: '—', ndash: '–' };

/** The character references Markdown text may hold: `&amp;`, `&#169;`, `&#xA9;` and a few names. */
export function decodeEntities(text: string): string {
  return text.replace(/&(#x[0-9a-f]{1,6}|#\d{1,7}|[a-z]{2,8});/gi, (whole, body: string) => {
    if (body[0] === '#') {
      const code = body[1] === 'x' || body[1] === 'X' ? parseInt(body.slice(2), 16) : parseInt(body.slice(1), 10);
      return code > 0 && code <= 0x10ffff && !(code >= 0xd800 && code <= 0xdfff) ? String.fromCodePoint(code) : whole;
    }
    return NAMED[body.toLowerCase()] ?? whole;
  });
}

interface Marks {
  bold?: boolean;
  italic?: boolean;
  strike?: boolean;
  link?: string;
}

function inlines(tokens: readonly Token[] | undefined, marks: Marks = {}): Inline[] {
  const out: Inline[] = [];
  for (const token of tokens ?? []) {
    switch (token.type) {
      case 'text': {
        const text = token as Tokens.Text;
        if (text.tokens?.length) out.push(...inlines(text.tokens, marks));
        else out.push({ text: decodeEntities(text.text), ...marks });
        break;
      }
      case 'escape':
        out.push({ text: (token as Tokens.Escape).text, ...marks });
        break;
      case 'strong':
        out.push(...inlines((token as Tokens.Strong).tokens, { ...marks, bold: true }));
        break;
      case 'em':
        out.push(...inlines((token as Tokens.Em).tokens, { ...marks, italic: true }));
        break;
      case 'del':
        out.push(...inlines((token as Tokens.Del).tokens, { ...marks, strike: true }));
        break;
      case 'codespan':
        out.push({ text: (token as Tokens.Codespan).text, ...marks, code: true });
        break;
      case 'link': {
        const link = token as Tokens.Link;
        const href = safeLink(link.href);
        out.push(...inlines(link.tokens, href ? { ...marks, link: href } : marks));
        break;
      }
      case 'image':
        if ((token as Tokens.Image).text) out.push({ text: decodeEntities((token as Tokens.Image).text), ...marks });
        break;
      case 'br':
        out.push({ text: '\n', ...marks });
        break;
      // Raw HTML is dropped.
      default:
        break;
    }
  }
  return merge(out);
}

/** Neighbors with the same marks become one run. */
function merge(runs: Inline[]): Inline[] {
  const out: Inline[] = [];
  for (const run of runs) {
    if (!run.text) continue;
    const last = out.at(-1);
    if (last && !!last.bold === !!run.bold && !!last.italic === !!run.italic && !!last.strike === !!run.strike && !!last.code === !!run.code && last.link === run.link) {
      last.text += run.text;
    } else out.push({ ...run });
  }
  return out;
}

function listItems(list: Tokens.List, level: number, out: ListItem[]): void {
  for (const item of list.items) {
    const own: Inline[] = [];
    const nested: Tokens.List[] = [];
    for (const token of item.tokens) {
      if (token.type === 'list') nested.push(token as Tokens.List);
      else if (token.type === 'text' || token.type === 'paragraph') {
        if (own.length) own.push({ text: ' ' });
        own.push(...inlines((token as Tokens.Text | Tokens.Paragraph).tokens ?? [{ type: 'text', raw: token.raw, text: (token as Tokens.Text).text } as Token]));
      } else if (token.type === 'code') {
        if (own.length) own.push({ text: ' ' });
        own.push({ text: (token as Tokens.Code).text, code: true });
      }
    }
    if (item.task) own.unshift({ text: item.checked ? '☑ ' : '☐ ' });
    out.push({ inlines: merge(own), level: Math.min(level, 8), ordered: list.ordered });
    for (const child of nested) listItems(child, level + 1, out);
  }
}

function blocksOf(tokens: readonly Token[]): Block[] {
  const blocks: Block[] = [];
  for (const token of tokens) {
    switch (token.type) {
      case 'heading': {
        const heading = token as Tokens.Heading;
        blocks.push({ type: 'heading', level: heading.depth, inlines: inlines(heading.tokens) });
        break;
      }
      case 'paragraph': {
        const found = inlines((token as Tokens.Paragraph).tokens);
        if (inlineText(found).trim()) blocks.push({ type: 'paragraph', inlines: found });
        break;
      }
      case 'text': {
        const found = inlines((token as Tokens.Text).tokens ?? [token]);
        if (inlineText(found).trim()) blocks.push({ type: 'paragraph', inlines: found });
        break;
      }
      case 'list': {
        const items: ListItem[] = [];
        listItems(token as Tokens.List, 0, items);
        if (items.length) blocks.push({ type: 'list', items });
        break;
      }
      case 'table': {
        const table = token as Tokens.Table;
        const cell = (c: Tokens.TableCell) => inlineText(inlines(c.tokens));
        blocks.push({ type: 'table', rows: [table.header.map(cell), ...table.rows.map((row) => row.map(cell))], header: true });
        break;
      }
      case 'code':
        blocks.push({ type: 'code', text: (token as Tokens.Code).text });
        break;
      case 'blockquote': {
        const inner = blocksOf((token as Tokens.Blockquote).tokens);
        if (inner.length) blocks.push({ type: 'quote', blocks: inner });
        break;
      }
      case 'hr':
        blocks.push({ type: 'rule' });
        break;
      // space, html and link definitions add nothing.
      default:
        break;
    }
  }
  return blocks;
}

const lex = (markdown: string) => new Lexer({ gfm: true }).lex(markdown.replace(/\r\n?/g, '\n'));

export function markdownBlocks(markdown: string): Block[] {
  return blocksOf(lex(markdown));
}

/** Slides: the Markdown split at its rules (a line of `---` with a blank line above it). */
export function markdownSlides(markdown: string): Block[][] {
  const slides: Token[][] = [[]];
  for (const token of lex(markdown)) {
    if (token.type === 'hr') slides.push([]);
    else slides.at(-1)!.push(token);
  }
  return slides.map(blocksOf).filter((blocks) => blocks.length > 0);
}

/** Plain text: paragraphs at blank lines, each line kept. */
export function textBlocks(text: string): Block[] {
  return text
    .replace(/\r\n?/g, '\n')
    .split(/\n\s*\n/)
    .map((part) => part.replace(/^\n+|\n+$/g, ''))
    .filter((part) => part.trim())
    .map((part) => ({ type: 'paragraph' as const, inlines: [{ text: part }] }));
}
