// HTML into blocks, for convert_document: headings, paragraphs, lists, tables, quotes, code and
// rules, with bold, italic, struck, code and link marks. Scripts, styles and every attribute but
// href are ignored; nothing is loaded (contracts/documents.md, "convert_document"). Framework-free.
import { parseDocument } from 'htmlparser2';
import { type Block, type Inline, inlineText, type ListItem, safeLink } from './blocks.js';

interface Node {
  type: string;
  name?: string;
  data?: string;
  attribs?: Record<string, string>;
  children?: Node[];
}

/** Deeper than this, an element's content is read as plain text. */
const MAX_DEPTH = 64;
const SKIPPED = new Set(['script', 'style', 'head', 'title', 'template', 'noscript', 'iframe', 'object', 'embed', 'svg', 'math', 'canvas', 'video', 'audio', 'select', 'button', 'input', 'textarea', 'form']);
const BLOCKS = new Set(['p', 'div', 'section', 'article', 'main', 'header', 'footer', 'aside', 'nav', 'figure', 'figcaption', 'body', 'html', 'ul', 'ol', 'li', 'table', 'blockquote', 'pre', 'hr', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'dl', 'dt', 'dd', 'address', 'details', 'summary', 'center']);

const isElement = (node: Node) => node.type === 'tag' || node.type === 'script' || node.type === 'style';

/** The text under a node, read without recursion, so no depth of nesting can overflow the stack. */
function textContent(root: Node): string {
  let out = '';
  const stack: Node[] = [root];
  while (stack.length) {
    const node = stack.pop()!;
    if (node.type === 'text') out += node.data ?? '';
    else if (isElement(node) && !SKIPPED.has(node.name ?? '')) {
      if (node.name === 'br') out += '\n';
      else for (let i = (node.children?.length ?? 0) - 1; i >= 0; i--) stack.push(node.children![i]!);
    }
  }
  return out;
}

const collapse = (text: string) => text.replace(/[ \t\r\n\f]+/g, ' ');

function inlinesOf(nodes: readonly Node[], marks: Omit<Inline, 'text'>, depth: number): Inline[] {
  const out: Inline[] = [];
  for (const node of nodes) {
    if (node.type === 'text') {
      out.push({ text: collapse(node.data ?? ''), ...marks });
      continue;
    }
    if (!isElement(node) || SKIPPED.has(node.name ?? '')) continue;
    const name = node.name ?? '';
    if (depth > MAX_DEPTH) {
      out.push({ text: collapse(textContent(node)), ...marks });
      continue;
    }
    const children = node.children ?? [];
    switch (name) {
      case 'br':
        out.push({ text: '\n', ...marks });
        break;
      case 'strong':
      case 'b':
        out.push(...inlinesOf(children, { ...marks, bold: true }, depth + 1));
        break;
      case 'em':
      case 'i':
        out.push(...inlinesOf(children, { ...marks, italic: true }, depth + 1));
        break;
      case 's':
      case 'del':
      case 'strike':
        out.push(...inlinesOf(children, { ...marks, strike: true }, depth + 1));
        break;
      case 'code':
      case 'kbd':
      case 'samp':
        out.push({ text: textContent(node), ...marks, code: true });
        break;
      case 'a': {
        const href = safeLink(node.attribs?.href);
        out.push(...inlinesOf(children, href ? { ...marks, link: href } : marks, depth + 1));
        break;
      }
      case 'img':
        if (node.attribs?.alt) out.push({ text: node.attribs.alt, ...marks });
        break;
      default:
        out.push(...inlinesOf(children, marks, depth + 1));
    }
  }
  return out;
}

/** Runs with spaces trimmed at the ends and around line breaks, and empty runs dropped. */
function tidy(runs: Inline[]): Inline[] {
  const out = runs.filter((run) => run.text);
  if (out.length) {
    out[0] = { ...out[0]!, text: out[0]!.text.replace(/^ +/, '') };
    out[out.length - 1] = { ...out.at(-1)!, text: out.at(-1)!.text.replace(/ +$/, '') };
  }
  return out.map((run) => ({ ...run, text: run.text.replace(/ *\n */g, '\n') })).filter((run) => run.text);
}

class Walker {
  readonly blocks: Block[] = [];
  private pending: Node[] = [];

  /** Loose inline content between blocks becomes a paragraph. */
  flush(into: Block[]): void {
    if (!this.pending.length) return;
    const runs = tidy(inlinesOf(this.pending, {}, 0));
    this.pending = [];
    if (inlineText(runs).trim()) into.push({ type: 'paragraph', inlines: runs });
  }

  walk(nodes: readonly Node[], into: Block[], depth: number): void {
    for (const node of nodes) {
      const name = node.name ?? '';
      if (node.type === 'text' || (isElement(node) && !BLOCKS.has(name) && !SKIPPED.has(name))) {
        this.pending.push(node);
        continue;
      }
      if (!isElement(node) || SKIPPED.has(name)) continue;
      this.flush(into);
      if (depth > MAX_DEPTH) {
        const text = collapse(textContent(node)).trim();
        if (text) into.push({ type: 'paragraph', inlines: [{ text }] });
        continue;
      }
      const children = node.children ?? [];
      if (/^h[1-6]$/.test(name)) {
        const runs = tidy(inlinesOf(children, {}, depth + 1));
        if (inlineText(runs).trim()) into.push({ type: 'heading', level: Number(name[1]), inlines: runs });
      } else if (name === 'p' || name === 'dt' || name === 'dd' || name === 'summary' || name === 'figcaption') {
        const runs = tidy(inlinesOf(children, {}, depth + 1));
        if (inlineText(runs).trim()) into.push({ type: 'paragraph', inlines: runs });
      } else if (name === 'ul' || name === 'ol') {
        const items: ListItem[] = [];
        this.list(node, 0, items, depth + 1);
        if (items.length) into.push({ type: 'list', items });
      } else if (name === 'table') {
        const rows = this.rows(node, depth + 1);
        if (rows.length) into.push({ type: 'table', rows, header: true });
      } else if (name === 'blockquote') {
        const inner: Block[] = [];
        this.walk(children, inner, depth + 1);
        this.flush(inner);
        if (inner.length) into.push({ type: 'quote', blocks: inner });
      } else if (name === 'pre') {
        const text = textContent(node).replace(/^\n/, '').replace(/\s+$/, '');
        if (text) into.push({ type: 'code', text });
      } else if (name === 'hr') {
        into.push({ type: 'rule' });
      } else {
        this.walk(children, into, depth + 1);
        this.flush(into);
      }
    }
  }

  private list(node: Node, level: number, items: ListItem[], depth: number): void {
    const ordered = node.name === 'ol';
    for (const child of node.children ?? []) {
      if (!isElement(child)) continue;
      if (child.name === 'ul' || child.name === 'ol') {
        this.list(child, level + 1, items, depth + 1);
        continue;
      }
      if (child.name !== 'li') continue;
      const own = (child.children ?? []).filter((n) => !(isElement(n) && (n.name === 'ul' || n.name === 'ol')));
      const runs = tidy(inlinesOf(own, {}, depth + 1));
      if (inlineText(runs).trim()) items.push({ inlines: runs, level: Math.min(level, 8), ordered });
      for (const nested of child.children ?? []) {
        if (isElement(nested) && (nested.name === 'ul' || nested.name === 'ol') && depth < MAX_DEPTH) this.list(nested, level + 1, items, depth + 1);
      }
    }
  }

  private rows(table: Node, depth: number): string[][] {
    const rows: string[][] = [];
    const visit = (node: Node, d: number) => {
      for (const child of node.children ?? []) {
        if (!isElement(child)) continue;
        if (child.name === 'tr') {
          const cells = (child.children ?? []).filter((c) => isElement(c) && (c.name === 'td' || c.name === 'th'));
          const row = cells.map((cell) => collapse(textContent(cell)).trim());
          if (row.some(Boolean)) rows.push(row);
        } else if (['thead', 'tbody', 'tfoot'].includes(child.name ?? '') && d < MAX_DEPTH) visit(child, d + 1);
      }
    };
    visit(table, depth);
    return rows;
  }
}

export function htmlBlocks(html: string): Block[] {
  const document = parseDocument(html, { decodeEntities: true }) as unknown as Node;
  const walker = new Walker();
  walker.walk(document.children ?? [], walker.blocks, 0);
  // Inline content after the last block.
  walker.flush(walker.blocks);
  return walker.blocks;
}
