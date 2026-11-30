import { describe, expect, it } from 'vitest';
import { extractDocument } from '../extract.js';
import { DocumentError, LIMITS } from '../formats.js';
import { serialToText } from '../read-xlsx.js';
import { docxFile, minimalPdf, p, xlsxFile, zipOf } from './fixtures.js';

const read = (format: Parameters<typeof extractDocument>[0], bytes: Uint8Array, options = {}, name = `file.${format}`) => extractDocument(format, bytes, name, options, 'read');
const index = (format: Parameters<typeof extractDocument>[0], bytes: Uint8Array) => extractDocument(format, bytes, `file.${format}`, {}, 'index');
const fails = (promise: Promise<unknown>) => promise.then(() => '', (error: unknown) => (error instanceof DocumentError ? error.message : `not a DocumentError: ${String(error)}`));

describe('PDFs', () => {
  const pdf = minimalPdf([['Investor update', 'Revenue grew 40% (year on year)', '', 'Burn is down.'], ['Hiring plan'], []]);

  it('reads each page under its heading, with a blank line where the text jumps', async () => {
    const answer = await read('pdf', pdf);
    expect(answer.meta).toEqual({ format: 'pdf', pages: 3, shown: 'pages 1-3', truncated: false });
    expect(answer.text).toBe(
      '## Page 1\n\nInvestor update\nRevenue grew 40% (year on year)\n\nBurn is down.\n\n## Page 2\n\nHiring plan\n\n## Page 3\n\n(No text on this page.)',
    );
  });

  it('reads the pages asked for, and says how to read on', async () => {
    expect((await read('pdf', pdf, { pages: '2' })).text).toBe('## Page 2\n\nHiring plan');
    const many = minimalPdf(Array.from({ length: 60 }, (_, i) => [`Page text ${i + 1}`]));
    const answer = await read('pdf', many);
    expect(answer.meta).toMatchObject({ pages: 60, shown: 'pages 1-50', truncated: true, note: 'Read on with pages "51-60".' });
    expect((await read('pdf', many, { pages: '58-' })).meta).toMatchObject({ shown: 'pages 58-60', truncated: false });
    expect(await fails(read('pdf', pdf, { pages: 'all' }))).toContain('pages must be page numbers');
    expect(await fails(read('pdf', pdf, { pages: '9' }))).toBe('This PDF has 3 pages.');
    expect(await fails(read('pdf', pdf, { sheet: 'Q4' }))).toContain('sheet and rows are for spreadsheets');
  });

  it('cuts at the answer limit at a page, and inside the first page when it alone is too long', async () => {
    const line = 'x'.repeat(90);
    const long = minimalPdf([Array.from({ length: 700 }, () => line), Array.from({ length: 700 }, () => line), ['Last']]);
    const answer = await read('pdf', long);
    expect(answer.meta).toMatchObject({ shown: 'pages 1', truncated: true, note: 'Read on with pages "2-3".' });
    const huge = minimalPdf([Array.from({ length: 1200 }, () => line)]);
    const cut = await read('pdf', huge);
    expect(cut.text.length).toBeLessThanOrEqual(LIMITS.answerChars);
    expect(cut.meta.note).toContain('Page 1 was cut');
  });

  it('says when pages have no text layer', async () => {
    expect((await read('pdf', minimalPdf([[], []]))).meta.note).toContain('no text layer');
  });

  it('indexes the text alone', async () => {
    expect((await index('pdf', pdf)).text).toBe('Investor update\nRevenue grew 40% (year on year)\n\nBurn is down.\n\nHiring plan');
  });

  it('refuses what is not a PDF, a damaged one, and an encrypted one', async () => {
    expect(await fails(read('pdf', new TextEncoder().encode('hello')))).toContain("isn't a PDF");
    expect(await fails(read('pdf', new TextEncoder().encode('%PDF-1.4\ngarbage')))).toContain('may be damaged');
    const locked = minimalPdf([['Secret']], { trailer: '/Encrypt << /Filter /Standard /V 1 /R 2 /O (aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa) /U (bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb) /P -4 >> /ID [<00112233445566778899aabbccddeeff> <00112233445566778899aabbccddeeff>]' });
    expect(await fails(read('pdf', locked))).toMatch(/password-protected|damaged/);
  });
});

describe('Word files', () => {
  const body = [
    p('Q4 investor update', { style: 'Title' }),
    p('Highlights', { style: 'Heading1' }),
    p('Revenue grew 40%'),
    p('Bookings doubled', { numId: 1 }),
    p('Churn fell', { numId: 1, level: 1 }),
    p('Hire two engineers', { numId: 2 }),
    p('Open the Austin office', { numId: 2 }),
    p('Plan', { style: 'Kop2' }),
    p('Outline', { style: 'Custom' }),
    '<w:tbl><w:tr><w:tc>' + p('Metric') + '</w:tc><w:tc>' + p('Q4') + '</w:tc></w:tr><w:tr><w:tc>' + p('ARR') + '</w:tc><w:tc>' + p('$1.2M | up') + '</w:tc></w:tr></w:tbl>',
    // A tracked change: the inserted words count, the deleted ones don't. A field code is left out.
    '<w:p><w:r><w:t>Cash: </w:t></w:r><w:ins><w:r><w:t>18 months</w:t></w:r></w:ins><w:del><w:r><w:delText>12 months</w:delText></w:r></w:del><w:r><w:instrText>PAGE</w:instrText></w:r></w:p>',
    // A text box with a fallback copy: read once.
    '<w:p><w:r><mc:AlternateContent><mc:Choice><w:txbxContent>' + p('Boxed note') + '</w:txbxContent></mc:Choice><mc:Fallback><w:txbxContent>' + p('Boxed note') + '</w:txbxContent></mc:Fallback></mc:AlternateContent></w:r></w:p>',
    p('&amp; &lt;done&gt; &lol;'),
  ].join('');

  it('reads headings, lists, tables and text in order', async () => {
    const answer = await read('docx', docxFile(body));
    expect(answer.text).toBe(
      [
        '# Q4 investor update',
        '# Highlights',
        'Revenue grew 40%',
        '- Bookings doubled\n  - Churn fell',
        '1. Hire two engineers\n2. Open the Austin office',
        '## Plan',
        '### Outline',
        '| Metric | Q4 |\n|---|---|\n| ARR | $1.2M \\| up |',
        'Cash: 18 months',
        'Boxed note',
        '& <done> &lol;',
      ].join('\n\n'),
    );
    expect(answer.meta).toMatchObject({ format: 'docx', shown: 'the whole text', truncated: false });
  });

  it('reads on from an offset when the text is cut', async () => {
    const paragraphs = Array.from({ length: 1500 }, (_, i) => p(`Paragraph ${i} ${'words '.repeat(15)}`)).join('');
    const first = await read('docx', docxFile(paragraphs));
    expect(first.meta.truncated).toBe(true);
    const offset = Number(/offset (\d+)/.exec(first.meta.note!)![1]);
    const second = await read('docx', docxFile(paragraphs), { offset });
    expect(second.meta.truncated).toBe(false);
    expect(first.text.length + second.text.length).toBeGreaterThanOrEqual(first.meta.characters! - 2);
    expect(second.text.trimEnd().endsWith('Paragraph 1499 ' + 'words '.repeat(14) + 'words')).toBe(true);
    expect(await fails(read('docx', docxFile(paragraphs), { pages: '2' }))).toContain('no fixed pages');
  });

  it('refuses a zip that is not a Word file, and a password-protected one', async () => {
    expect(await fails(read('docx', zipOf({ 'a.txt': 'x' })))).toContain('no word/document.xml');
    expect(await fails(read('docx', new Uint8Array([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1])))).toContain('password-protected');
    expect(await fails(read('docx', new TextEncoder().encode('plain text')))).toContain("isn't a zip archive");
  });
});

describe('spreadsheets', () => {
  const summary = [
    '<row r="1"><c r="A1" t="s"><v>0</v></c><c r="B1" t="s"><v>1</v></c><c r="C1" t="inlineStr"><is><t>Closed</t></is></c></row>',
    '<row r="2"><c r="A2" t="s"><v>2</v></c><c r="B2"><v>120000.30000000002</v></c><c r="C2" s="1"><v>46353</v></c></row>',
    '<row r="3"><c r="A3" t="s"><v>3</v></c><c r="B3"><f>B2*2</f><v>240000.6</v></c><c r="C3" t="b"><v>1</v></c></row>',
    '<row r="5"><c r="A5" t="e"><v>#DIV/0!</v></c><c r="B5"><f>SUM(B2:B3)</f></c><c r="D5" s="2"><v>4</v></c></row>',
  ].join('');
  const file = xlsxFile(
    [
      { name: 'Summary', data: summary },
      { name: 'Detail', data: Array.from({ length: 1500 }, (_, i) => `<row r="${i + 1}"><c r="A${i + 1}"><v>${i + 1}</v></c><c r="B${i + 1}" t="s"><v>4</v></c></row>`).join('') },
      { name: 'Hidden', data: '', state: 'hidden' },
    ],
    ['Month', 'Revenue', 'October', 'November', 'Acme row'],
  );

  it('shows cells by address, as Excel shows them', async () => {
    const answer = await read('xlsx', file, { sheet: 'summary' });
    expect(answer.text).toBe(
      [
        '## Sheet: Summary (A1:D5)',
        '',
        '|   | A | B | C | D |',
        '|---|---|---|---|---|',
        '| 1 | Month | Revenue | Closed |  |',
        '| 2 | October | 120000.3 | 2026-11-27 |  |',
        '| 3 | November | 240000.6 | TRUE |  |',
        '| 4 |  |  |  |  |',
        '| 5 | #DIV/0! | =SUM(B2:B3) |  | 4 |',
      ].join('\n'),
    );
    expect(answer.meta.sheets).toEqual([
      { name: 'Summary', range: 'A1:D5', rows: 5, columns: 4 },
      { name: 'Detail', range: null, rows: 0, columns: 0 },
      { name: 'Hidden', range: null, rows: 0, columns: 0, hidden: true },
    ]);
    expect(answer.meta.shown).toBe('Summary A1:D5');
  });

  it('reads every sheet in order, at most 1,000 rows at a time, and says how to read on', async () => {
    const answer = await read('xlsx', file);
    expect(answer.meta.shown).toBe('Summary A1:D5, Detail rows 1-1000');
    expect(answer.meta.truncated).toBe(true);
    expect(answer.meta.note).toContain('Read on with sheet "Detail" and rows "1001-1500".');
    const rest = await read('xlsx', file, { sheet: '2', rows: '1001-1500' });
    expect(rest.meta).toMatchObject({ shown: 'Detail rows 1001-1500', truncated: false });
    expect(rest.text.split('\n')[4]).toBe('| 1001 | 1001 | Acme row |');
    expect(await fails(read('xlsx', file, { sheet: 'Q9' }))).toBe('There is no sheet "Q9". The sheets are: "Summary", "Detail", "Hidden".');
    expect(await fails(read('xlsx', file, { rows: 'ten' }))).toContain('rows must be');
  });

  it('indexes every cell as text', async () => {
    const text = (await index('xlsx', file)).text;
    expect(text).toContain('Month Revenue Closed');
    expect(text).toContain('October 120000.3 2026-11-27');
    expect(text).toContain('1500 Acme row');
  });

  it('turns date serials into dates and times', () => {
    expect(serialToText(46353, false)).toBe('2026-11-27');
    expect(serialToText(46353.5, false)).toBe('2026-11-27 12:00');
    expect(serialToText(0.25, false)).toBe('06:00');
    expect(serialToText(0, true)).toBe('1904-01-01');
  });

  it('reads a CSV file as one sheet', async () => {
    const csv = new TextEncoder().encode('﻿Name,Amount,Note\nAlex Morgan,120,"Paid, in full"\nSam Taylor,80,"said ""soon""\nnext week"\n');
    const answer = await read('csv', csv, {}, 'Q4 payments.csv');
    expect(answer.text).toBe(
      [
        '## Sheet: Q4 payments (A1:C3)',
        '',
        '|   | A | B | C |',
        '|---|---|---|---|',
        '| 1 | Name | Amount | Note |',
        '| 2 | Alex Morgan | 120 | Paid, in full |',
        '| 3 | Sam Taylor | 80 | said "soon" next week |',
      ].join('\n'),
    );
    expect((await read('csv', new TextEncoder().encode('a;b\n1;2\n'))).text).toContain('| 2 | 1 | 2 |');
  });
});

describe('decks', () => {
  const slide = (shapes: string) =>
    `<?xml version="1.0"?><p:sld xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main" xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main"><p:cSld><p:spTree>${shapes}</p:spTree></p:cSld></p:sld>`;
  const shape = (placeholder: string | null, paragraphs: string[]) =>
    `<p:sp><p:nvSpPr><p:nvPr>${placeholder ? `<p:ph type="${placeholder}"/>` : ''}</p:nvPr></p:nvSpPr><p:txBody>${paragraphs.map((text) => `<a:p><a:r><a:t>${text}</a:t></a:r></a:p>`).join('')}</p:txBody></p:sp>`;
  const deck = zipOf({
    'ppt/presentation.xml':
      '<?xml version="1.0"?><p:presentation xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><p:sldIdLst><p:sldId id="257" r:id="rId3"/><p:sldId id="256" r:id="rId2"/></p:sldIdLst></p:presentation>',
    'ppt/_rels/presentation.xml.rels':
      '<?xml version="1.0"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId2" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/slide" Target="slides/slide1.xml"/><Relationship Id="rId3" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/slide" Target="slides/slide2.xml"/></Relationships>',
    'ppt/slides/slide1.xml': slide(
      shape('title', ['Market']) +
        shape('body', ['Large and growing', 'Underserved']) +
        shape(null, ['Source: Acme research']) +
        shape('sldNum', ['2']) +
        '<p:graphicFrame><a:graphic><a:graphicData><a:tbl><a:tr><a:tc><a:txBody><a:p><a:r><a:t>Segment</a:t></a:r></a:p></a:txBody></a:tc><a:tc><a:txBody><a:p><a:r><a:t>Size</a:t></a:r></a:p></a:txBody></a:tc></a:tr><a:tr><a:tc><a:txBody><a:p><a:r><a:t>SMB</a:t></a:r></a:p></a:txBody></a:tc><a:tc><a:txBody><a:p><a:r><a:t>$4B</a:t></a:r></a:p></a:txBody></a:tc></a:tr></a:tbl></a:graphicData></a:graphic></p:graphicFrame>',
    ),
    'ppt/slides/_rels/slide1.xml.rels':
      '<?xml version="1.0"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/notesSlide" Target="../notesSlides/notesSlide1.xml"/></Relationships>',
    'ppt/notesSlides/notesSlide1.xml': slide(shape('sldImg', ['']) + shape('body', ['Say the TAM slowly.'])),
    'ppt/slides/slide2.xml': slide(shape('ctrTitle', ['Acme seed deck']) + shape('subTitle', ['November 2026'])),
  });

  it('reads slides in the deck order, with titles, bullets, tables and notes', async () => {
    const answer = await read('pptx', deck);
    expect(answer.meta).toEqual({ format: 'pptx', slides: 2, shown: 'slides 1-2', truncated: false });
    expect(answer.text).toBe(
      [
        '## Slide 1: Acme seed deck',
        'November 2026',
        '## Slide 2: Market',
        '- Large and growing\n- Underserved',
        'Source: Acme research',
        '| Segment | Size |\n|---|---|\n| SMB | $4B |',
        '> Notes: Say the TAM slowly.',
      ].join('\n\n'),
    );
    expect((await read('pptx', deck, { pages: '2' })).text.startsWith('## Slide 2: Market')).toBe(true);
    expect(await fails(read('pptx', deck, { pages: '5' }))).toBe('This deck has 2 slides.');
  });
});

describe('zip limits', () => {
  it('refuses a part that unpacks to far more than its size (a zip bomb)', async () => {
    const bomb = zipOf({ 'word/document.xml': `<w:document><w:body>${' '.repeat(40 * 1024 * 1024)}</w:body></w:document>` });
    expect(bomb.length).toBeLessThan(200 * 1024);
    expect(await fails(read('docx', bomb))).toContain('looks like a zip bomb');
  });

  it('refuses a part larger than the limit, and an archive of too many parts', async () => {
    // A header that says the part unpacks to 65 MiB is refused before anything is unpacked.
    const big = Buffer.from(docxFile(p('Body')));
    const name = Buffer.from('word/document.xml');
    for (let at = big.indexOf(name); at >= 0; at = big.indexOf(name, at + 1)) {
      if (big.readUInt32LE(at - 46) === 0x02014b50) big.writeUInt32LE(65 * 1024 * 1024, at - 46 + 24);
    }
    expect(await fails(read('docx', new Uint8Array(big)))).toContain('more than 64 MiB');
    const many = zipOf(Object.fromEntries(Array.from({ length: LIMITS.zipEntries + 1 }, (_, i) => [`f${i}.xml`, 'x'])));
    expect(await fails(read('docx', many))).toContain('more than 10000 parts');
  }, 30_000);

  it('never unpacks more than a part header says, whatever the data holds', async () => {
    const file = docxFile(p('A short body'));
    // Shrink the declared size of word/document.xml in both headers: the reader gets a cut part.
    const bytes = Buffer.from(file);
    const name = Buffer.from('word/document.xml');
    for (let at = bytes.indexOf(name); at >= 0; at = bytes.indexOf(name, at + 1)) {
      if (bytes.readUInt32LE(at - 30) === 0x04034b50) bytes.writeUInt32LE(40, at - 30 + 22);
      if (bytes.readUInt32LE(at - 46) === 0x02014b50) bytes.writeUInt32LE(40, at - 46 + 24);
    }
    const answer = await read('docx', new Uint8Array(bytes)).catch(() => null);
    expect(answer === null || !answer.text.includes('A short body')).toBe(true);
  });

  it('refuses files over the size limit before parsing', async () => {
    expect(await fails(read('pdf', new Uint8Array(LIMITS.fileBytes + 1)))).toContain('larger than 25 MiB');
  });
});
