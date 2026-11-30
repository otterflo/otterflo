import { sanitizeArtboard } from '@otterflo/design';
import { strFromU8, unzipSync } from 'fflate';
import { describe, expect, it } from 'vitest';
import { convertDocument, type Converted } from '../convert.js';
import { extractDocument } from '../extract.js';
import { DocumentError } from '../formats.js';
import { htmlBlocks } from '../html.js';
import { markdownBlocks, markdownSlides } from '../markdown.js';
import { printHtml } from '../print-html.js';
import { sheetNames } from '../write-xlsx.js';

const file = (converted: Converted) => {
  if (converted.kind !== 'file') throw new Error('expected a file');
  return converted.bytes;
};
const fails = (promise: Promise<unknown>) => promise.then(() => '', (error: unknown) => (error instanceof DocumentError ? error.message : `not a DocumentError: ${String(error)}`));

const UPDATE = `# Q4 investor update

Revenue grew **40%** and burn is *down*. See [the deck](https://acme.example/deck) and \`arr.sql\`.

## Highlights

- Bookings doubled
  - Churn fell to 2%
- Hired Dana Brooks

1. Raise the seed extension
2. Open the Austin office

| Metric | Q3 | Q4 |
|---|---|---|
| ARR | $0.9M | $1.2M |

> Cash lasts 18 months.

\`\`\`
runway = cash / burn
\`\`\`

---

Thanks, Alex Morgan &amp; team
`;

describe('Markdown and HTML into blocks', () => {
  it('reads Markdown, dropping raw HTML and keeping alt text', () => {
    const blocks = markdownBlocks('# Title\n\nText <b>raw</b> ![Logo](logo.png) [link](javascript:alert(1)) [ok](https://acme.example)\n');
    expect(blocks).toEqual([
      { type: 'heading', level: 1, inlines: [{ text: 'Title' }] },
      { type: 'paragraph', inlines: [{ text: 'Text raw Logo link ' }, { text: 'ok', link: 'https://acme.example' }] },
    ]);
  });

  it('reads HTML, ignoring scripts, styles and attributes but href', () => {
    const blocks = htmlBlocks(
      '<html><head><title>x</title><style>p{}</style></head><body onload="x()"><h2>Plan</h2><p>Grow <b>fast</b><script>alert(1)</script></p>Loose <i>text</i><ul><li>One<ul><li>Two</li></ul></li></ul><table><tr><th>A</th></tr><tr><td>1</td></tr></table><pre>  code\n  more</pre><a href="https://acme.example">Acme</a></body></html>',
    );
    expect(blocks).toEqual([
      { type: 'heading', level: 2, inlines: [{ text: 'Plan' }] },
      { type: 'paragraph', inlines: [{ text: 'Grow ' }, { text: 'fast', bold: true }] },
      { type: 'paragraph', inlines: [{ text: 'Loose ' }, { text: 'text', italic: true }] },
      { type: 'list', items: [{ inlines: [{ text: 'One' }], level: 0, ordered: false }, { inlines: [{ text: 'Two' }], level: 1, ordered: false }] },
      { type: 'table', rows: [['A'], ['1']], header: true },
      { type: 'code', text: '  code\n  more' },
      { type: 'paragraph', inlines: [{ text: 'Acme', link: 'https://acme.example' }] },
    ]);
  });

  it('survives deeply nested HTML', () => {
    const deep = `${'<div>'.repeat(5000)}deep text${'</div>'.repeat(5000)}`;
    expect(htmlBlocks(deep)).toEqual([{ type: 'paragraph', inlines: [{ text: 'deep text' }] }]);
  });

  it('splits slides at rules', () => {
    expect(markdownSlides('# One\n\nA\n\n---\n\n# Two\n\n---\n\n').map((slide) => slide.length)).toEqual([2, 1]);
  });
});

describe('Word files', () => {
  it('writes Markdown as a .docx that reads back the same', async () => {
    const bytes = file(await convertDocument({ kind: 'markdown', to: 'docx', source: UPDATE, title: 'Q4 update' }));
    const xml = strFromU8(unzipSync(bytes)['word/document.xml']!);
    expect(xml).toContain('w:val="Heading1"');
    expect(xml).toContain('<w:b/>');
    const read = await extractDocument('docx', bytes, 'Q4 update.docx', {}, 'read');
    expect(read.text).toBe(
      [
        '# Q4 investor update',
        'Revenue grew 40% and burn is down. See the deck and arr.sql.',
        '## Highlights',
        '- Bookings doubled\n  - Churn fell to 2%\n- Hired Dana Brooks',
        '1. Raise the seed extension\n2. Open the Austin office',
        '| Metric | Q3 | Q4 |\n|---|---|---|\n| ARR | $0.9M | $1.2M |',
        'Cash lasts 18 months.',
        'runway = cash / burn',
        'Thanks, Alex Morgan & team',
      ].join('\n\n'),
    );
    const rels = strFromU8(unzipSync(bytes)['word/_rels/document.xml.rels']!);
    expect(rels).toContain('https://acme.example/deck');
  });

  it('writes HTML and text as .docx files', async () => {
    const html = file(await convertDocument({ kind: 'html', to: 'docx', source: '<h1>Board memo</h1><p>Approve the <em>budget</em>.</p>', title: 'Memo' }));
    expect((await extractDocument('docx', html, 'Memo.docx', {}, 'read')).text).toBe('# Board memo\n\nApprove the budget.');
    const text = file(await convertDocument({ kind: 'text', to: 'docx', source: 'First line\nsecond line\n\nNext paragraph', title: 'Notes' }));
    expect((await extractDocument('docx', text, 'Notes.docx', {}, 'read')).text).toBe('First line second line\n\nNext paragraph');
  });
});

describe('PDFs', () => {
  it('makes HTML the artboard sanitizer keeps as it is, styled by the print stylesheet', async () => {
    const converted = await convertDocument({ kind: 'markdown', to: 'pdf', source: UPDATE, title: 'Q4 update' });
    expect(converted.kind).toBe('print');
    if (converted.kind !== 'print') return;
    const { removed, html } = sanitizeArtboard(converted.html);
    expect(removed).toEqual([]);
    expect(html).toContain('<h1');
    expect(html).toContain('<table');
    expect(html).toContain('data-name="code-block"');
    expect(converted.css).toContain('[data-name="code-block"]');
  });

  it('never carries markup from the source into the page', () => {
    const html = printHtml(htmlBlocks('<p>Hi <img src="https://tracker.example/x.png" alt="pic"><script>alert(1)</script><a href="https://acme.example" onclick="x()">link</a></p>'));
    expect(html).not.toContain('script');
    expect(html).not.toContain('tracker');
    expect(html).not.toContain('onclick');
    expect(html).not.toContain('href');
    expect(html).toContain('Hi pic<span data-name="link">link</span>');
  });
});

describe('decks', () => {
  it('writes Markdown slides as a .pptx that reads back', async () => {
    const source = '# Acme seed deck\n\nNovember 2026\n\n---\n\n# Market\n\n- Large and growing\n- Underserved\n\n| Segment | Size |\n|---|---|\n| SMB | $4B |\n\nNotes: Say the TAM slowly.\n';
    const converted = await convertDocument({ kind: 'markdown', to: 'pptx', source, title: 'Seed deck' });
    expect(converted).toMatchObject({ kind: 'file', slides: 2 });
    const read = await extractDocument('pptx', file(converted), 'Seed deck.pptx', {}, 'read');
    expect(read.meta.slides).toBe(2);
    expect(read.text).toContain('## Slide 1: Acme seed deck');
    expect(read.text).toContain('November 2026');
    expect(read.text).toContain('## Slide 2: Market');
    expect(read.text).toContain('Large and growing');
    expect(read.text).toContain('| SMB | $4B |');
    expect(read.text).toContain('> Notes: Say the TAM slowly.');
  });

  it('refuses Markdown without slides, and too many slides', async () => {
    expect(await fails(convertDocument({ kind: 'markdown', to: 'pptx', source: '\n\n', title: 'x' }))).toContain('no slides');
    const many = Array.from({ length: 201 }, (_, i) => `# Slide ${i}`).join('\n\n---\n\n');
    expect(await fails(convertDocument({ kind: 'markdown', to: 'pptx', source: many, title: 'x' }))).toContain('At most 200 slides');
  });
});

describe('spreadsheets', () => {
  it('writes CSV as an .xlsx with numbers as numbers and text as text, never formulas', async () => {
    const csv = 'Month,Revenue,Note\nOctober,120000,=HYPERLINK("https://evil.example")\nNovember,1e3,007\n';
    const bytes = file(await convertDocument({ kind: 'csv', to: 'xlsx', source: csv, title: 'Q4 budget' }));
    const sheet = strFromU8(unzipSync(bytes)['xl/worksheets/sheet1.xml']!);
    expect(sheet).not.toContain('<f>');
    expect(sheet).toContain('<c r="B2"><v>120000</v></c>');
    expect(sheet).toContain('<c r="B3"><v>1000</v></c>');
    const read = await extractDocument('xlsx', bytes, 'Q4 budget.xlsx', {}, 'read');
    expect(read.text).toBe(
      [
        '## Sheet: Q4 budget (A1:C3)',
        '',
        '|   | A | B | C |',
        '|---|---|---|---|',
        '| 1 | Month | Revenue | Note |',
        '| 2 | October | 120000 | =HYPERLINK("https://evil.example") |',
        '| 3 | November | 1000 | 007 |',
      ].join('\n'),
    );
  });

  it('writes JSON tables, with a bold frozen header, dates and several sheets', async () => {
    const rows = [
      { month: 'October', revenue: 120000, closed: '2026-10-31', final: true },
      { month: 'November', revenue: 130000.5, note: { by: 'Sam Taylor' } },
    ];
    const one = file(await convertDocument({ kind: 'json', to: 'xlsx', source: JSON.stringify(rows), title: 'Revenue' }));
    const sheet = strFromU8(unzipSync(one)['xl/worksheets/sheet1.xml']!);
    expect(sheet).toContain('state="frozen"');
    expect(sheet).toContain('<c r="A1" s="2" t="inlineStr">');
    const read = await extractDocument('xlsx', one, 'Revenue.xlsx', {}, 'read');
    expect(read.text.split('\n').slice(4)).toEqual([
      '| 1 | month | revenue | closed | final | note |',
      '| 2 | October | 120000 | 2026-10-31 | TRUE |  |',
      '| 3 | November | 130000.5 |  |  | {"by":"Sam Taylor"} |',
    ]);
    const several = await convertDocument({ kind: 'json', to: 'xlsx', source: JSON.stringify({ sheets: [{ name: 'P&L', rows: [[1, 2]] }, { name: 'p&l', rows: [] }] }), title: 'x' });
    expect(several).toMatchObject({ sheets: 2 });
    expect((await extractDocument('xlsx', file(several), 'x.xlsx', {}, 'read')).meta.sheets!.map((s) => s.name)).toEqual(['P&L', 'p&l 2']);
  });

  it('names sheets as Excel allows', () => {
    expect(sheetNames(['Q4: plan/actual', 'History', '', 'a'.repeat(40), 'A'.repeat(40)])).toEqual([
      'Q4  plan actual',
      'History 1',
      'Sheet3',
      'a'.repeat(31),
      `${'A'.repeat(29)} 2`,
    ]);
  });

  it('refuses JSON that is not a table, and too many cells', async () => {
    expect(await fails(convertDocument({ kind: 'json', to: 'xlsx', source: '{"a": 1}', title: 'x' }))).toContain('A JSON table is');
    expect(await fails(convertDocument({ kind: 'json', to: 'xlsx', source: '[1, {"a": 2}]', title: 'x' }))).toContain('mixes objects and arrays');
    expect(await fails(convertDocument({ kind: 'json', to: 'xlsx', source: '{', title: 'x' }))).toContain("JSON can't be read");
    const big = JSON.stringify(Array.from({ length: 1001 }, () => Array.from({ length: 100 }, () => 1)));
    expect(await fails(convertDocument({ kind: 'json', to: 'xlsx', source: big, title: 'x' }))).toContain('At most 100,000 cells');
  });
});

it('refuses conversions a source can not make', async () => {
  expect(await fails(convertDocument({ kind: 'csv', to: 'docx', source: 'a', title: 'x' }))).toBe('This CSV file can become .xlsx, not .docx.');
  expect(await fails(convertDocument({ kind: 'html', to: 'pptx', source: '<p>a</p>', title: 'x' }))).toBe('This HTML file can become .docx or .pdf, not .pptx.');
  expect(await fails(convertDocument({ kind: 'markdown', to: 'docx', source: '   ', title: 'x' }))).toContain('no text');
});
