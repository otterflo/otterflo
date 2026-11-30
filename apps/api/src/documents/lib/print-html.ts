// Blocks as the HTML the design renderer prints to a paged PDF (contracts/documents.md, "The
// renderer's paged PDFs"): one artboard root holding plain elements the artboard sanitizer keeps,
// styled by a print stylesheet sent as the call's CSS. Elements are styled by tag and by
// `data-name`, the one attribute the sanitizer keeps for that. No links, scripts or images.
// Framework-free.
import { type Block, type Inline } from './blocks.js';

export const PAGE_SIZES = {
  /** CSS pixels (96 per inch). */
  letter: { width: 816, height: 1056 },
  a4: { width: 794, height: 1123 },
} as const;
export type PageSize = keyof typeof PAGE_SIZES;

/** Page margins, in CSS pixels: three quarters of an inch. */
export const PAGE_MARGIN = 72;

const escape = (text: string) => text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

function inlineHtml(inlines: readonly Inline[]): string {
  return inlines
    .map((inline) => {
      let html = escape(inline.text).replace(/\n/g, '<br>');
      if (inline.code) html = `<span data-name="code">${html}</span>`;
      if (inline.bold) html = `<strong>${html}</strong>`;
      if (inline.italic) html = `<em>${html}</em>`;
      if (inline.strike) html = `<s>${html}</s>`;
      // The sanitizer drops links: their text is underlined, without the address.
      if (inline.link) html = `<span data-name="link">${html}</span>`;
      return html;
    })
    .join('');
}

function listHtml(items: Extract<Block, { type: 'list' }>['items']): string {
  let html = '';
  const open: Array<'ul' | 'ol'> = [];
  for (const item of items) {
    const tag = item.ordered ? 'ol' : 'ul';
    while (open.length > item.level + 1) html += `</li></${open.pop()}>`;
    if (open.length === item.level + 1 && open.at(-1) !== tag) html += `</li></${open.pop()}>`;
    if (open.length === item.level + 1) html += '</li>';
    while (open.length < item.level + 1) {
      html += `<${tag}>`;
      open.push(tag);
    }
    html += `<li>${inlineHtml(item.inlines)}`;
  }
  while (open.length) html += `</li></${open.pop()}>`;
  return html;
}

function blockHtml(block: Block): string {
  switch (block.type) {
    case 'heading': {
      const level = Math.min(Math.max(block.level, 1), 6);
      return `<h${level}>${inlineHtml(block.inlines)}</h${level}>`;
    }
    case 'paragraph':
      return `<p>${inlineHtml(block.inlines)}</p>`;
    case 'list':
      return listHtml(block.items);
    case 'table': {
      const width = Math.max(1, ...block.rows.map((row) => row.length));
      const row = (cells: readonly string[], tag: 'th' | 'td') =>
        `<tr>${Array.from({ length: width }, (_, i) => `<${tag}>${escape(cells[i] ?? '')}</${tag}>`).join('')}</tr>`;
      const head = block.header && block.rows.length ? `<thead>${row(block.rows[0]!, 'th')}</thead>` : '';
      const body = (block.header ? block.rows.slice(1) : block.rows).map((cells) => row(cells, 'td')).join('');
      return `<table>${head}<tbody>${body}</tbody></table>`;
    }
    case 'code':
      return `<div data-name="code-block">${escape(block.text)}</div>`;
    case 'quote':
      return `<blockquote>${block.blocks.map(blockHtml).join('')}</blockquote>`;
    case 'rule':
      return '<hr>';
  }
}

/** The artboard to print: a root `div` holding the blocks. */
export function printHtml(blocks: readonly Block[]): string {
  return `<div data-artboard data-name="Document">${blocks.map(blockHtml).join('\n')}</div>`;
}

/** The print stylesheet. */
export const PRINT_CSS = `
body > [data-artboard] { width: auto; color: #1f1f1f; background: #ffffff; font-family: "Inter", "Helvetica Neue", Helvetica, Arial, "Liberation Sans", "DejaVu Sans", sans-serif; font-size: 11pt; line-height: 1.5; }
h1, h2, h3, h4, h5, h6 { line-height: 1.25; margin: 1.2em 0 0.5em; break-after: avoid; page-break-after: avoid; }
h1 { font-size: 22pt; margin-top: 0; }
h2 { font-size: 16pt; }
h3 { font-size: 13pt; }
h4, h5, h6 { font-size: 11pt; }
p { margin: 0 0 0.75em; orphans: 3; widows: 3; }
ul, ol { margin: 0 0 0.75em; padding-left: 1.5em; }
ul { list-style-type: disc; }
ol { list-style-type: decimal; }
li { margin: 0.2em 0; }
table { border-collapse: collapse; width: 100%; margin: 0.5em 0 1em; font-size: 10pt; }
thead { display: table-header-group; }
tr { break-inside: avoid; page-break-inside: avoid; }
th, td { border: 1px solid #bfbfbf; padding: 4px 8px; text-align: left; vertical-align: top; }
th { background: #f2f2f2; font-weight: 600; }
blockquote { margin: 0 0 0.75em; padding-left: 1em; border-left: 3px solid #bfbfbf; color: #595959; }
hr { border: none; border-top: 1px solid #bfbfbf; margin: 1.5em 0; }
[data-name="code"] { font-family: "DejaVu Sans Mono", "Liberation Mono", Menlo, Consolas, monospace; font-size: 0.9em; background: #f5f5f5; padding: 0 3px; border-radius: 3px; }
[data-name="code-block"] { white-space: pre-wrap; font-family: "DejaVu Sans Mono", "Liberation Mono", Menlo, Consolas, monospace; font-size: 9pt; line-height: 1.45; background: #f5f5f5; padding: 10px 12px; border-radius: 4px; margin: 0 0 0.75em; }
[data-name="link"] { text-decoration: underline; }
`;
