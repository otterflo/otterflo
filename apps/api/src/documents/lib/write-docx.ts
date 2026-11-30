// Blocks into a .docx file, with the docx library: Word's own heading styles, bullets and
// numbered lists (each list numbered from 1), tables with a bold header row, code in a
// monospace font, quotes indented, and links (contracts/documents.md, "convert_document").
// Framework-free.
import {
  AlignmentType,
  BorderStyle,
  Document,
  ExternalHyperlink,
  HeadingLevel,
  LevelFormat,
  Packer,
  Paragraph,
  type ParagraphChild,
  ShadingType,
  Table,
  TableCell,
  TableRow,
  TextRun,
  WidthType,
} from 'docx';
import type { Block, Inline } from './blocks.js';

const MONO = 'Consolas';
const HEADINGS = [HeadingLevel.HEADING_1, HeadingLevel.HEADING_2, HeadingLevel.HEADING_3, HeadingLevel.HEADING_4, HeadingLevel.HEADING_5, HeadingLevel.HEADING_6];
const ORDERED = 'otterflo-numbered';

/** Text runs, with a line break for each `\n`. */
function runs(inlines: readonly Inline[], extra: { italics?: boolean } = {}): ParagraphChild[] {
  const children: ParagraphChild[] = [];
  for (const inline of inlines) {
    const lines = inline.text.split('\n');
    const made = lines.map(
      (line, index) =>
        new TextRun({
          text: line,
          ...(index > 0 ? { break: 1 } : {}),
          ...(inline.bold ? { bold: true } : {}),
          ...(inline.italic || extra.italics ? { italics: true } : {}),
          ...(inline.strike ? { strike: true } : {}),
          ...(inline.code ? { font: MONO } : {}),
          ...(inline.link ? { style: 'Hyperlink' } : {}),
        }),
    );
    if (inline.link) children.push(new ExternalHyperlink({ link: inline.link, children: made }));
    else children.push(...made);
  }
  return children;
}

const cellBorder = { style: BorderStyle.SINGLE, size: 4, color: 'BFBFBF' };

function table(rows: string[][], header: boolean): Table {
  const width = Math.max(1, ...rows.map((row) => row.length));
  return new Table({
    width: { size: 100, type: WidthType.PERCENTAGE },
    borders: { top: cellBorder, bottom: cellBorder, left: cellBorder, right: cellBorder, insideHorizontal: cellBorder, insideVertical: cellBorder },
    rows: rows.map(
      (row, index) =>
        new TableRow({
          tableHeader: header && index === 0,
          children: Array.from(
            { length: width },
            (_, column) =>
              new TableCell({
                ...(header && index === 0 ? { shading: { type: ShadingType.CLEAR, color: 'auto', fill: 'F2F2F2' } } : {}),
                margins: { top: 60, bottom: 60, left: 100, right: 100 },
                children: [new Paragraph({ children: [new TextRun({ text: row[column] ?? '', ...(header && index === 0 ? { bold: true } : {}) })] })],
              }),
          ),
        }),
    ),
  });
}

function paragraphs(blocks: readonly Block[], state: { lists: number }, quoted = false): Array<Paragraph | Table> {
  const out: Array<Paragraph | Table> = [];
  const indent = quoted ? { left: 720 } : undefined;
  const quoteBorder = quoted ? { left: { style: BorderStyle.SINGLE, size: 12, color: 'BFBFBF', space: 12 } } : undefined;
  for (const block of blocks) {
    switch (block.type) {
      case 'heading':
        out.push(new Paragraph({ heading: HEADINGS[Math.min(Math.max(block.level, 1), 6) - 1], children: runs(block.inlines) }));
        break;
      case 'paragraph':
        out.push(new Paragraph({ children: runs(block.inlines, { italics: quoted }), ...(indent ? { indent, border: quoteBorder } : {}) }));
        break;
      case 'list': {
        const instance = ++state.lists;
        for (const item of block.items) {
          out.push(
            new Paragraph({
              children: runs(item.inlines),
              ...(item.ordered ? { numbering: { reference: ORDERED, level: item.level, instance } } : { bullet: { level: item.level } }),
            }),
          );
        }
        break;
      }
      case 'table':
        out.push(table(block.rows, block.header));
        // Word needs a paragraph between two tables, and after a table at the end.
        out.push(new Paragraph({}));
        break;
      case 'code':
        for (const line of block.text.split('\n')) {
          out.push(
            new Paragraph({
              spacing: { before: 0, after: 0 },
              shading: { type: ShadingType.CLEAR, color: 'auto', fill: 'F5F5F5' },
              children: [new TextRun({ text: line || ' ', font: MONO, size: 19 })],
            }),
          );
        }
        out.push(new Paragraph({}));
        break;
      case 'quote':
        out.push(...paragraphs(block.blocks, state, true));
        break;
      case 'rule':
        out.push(new Paragraph({ border: { bottom: { style: BorderStyle.SINGLE, size: 6, color: 'BFBFBF', space: 1 } }, children: [] }));
        break;
    }
  }
  return out;
}

const ORDERED_FORMATS = [LevelFormat.DECIMAL, LevelFormat.LOWER_LETTER, LevelFormat.LOWER_ROMAN];

export async function writeDocx(blocks: readonly Block[], title: string): Promise<Uint8Array> {
  const document = new Document({
    creator: 'Otterflo',
    title,
    styles: { default: { document: { run: { font: 'Calibri', size: 22 } } } },
    numbering: {
      config: [
        {
          reference: ORDERED,
          levels: Array.from({ length: 9 }, (_, level) => ({
            level,
            format: ORDERED_FORMATS[level % 3]!,
            text: `%${level + 1}.`,
            alignment: AlignmentType.START,
            style: { paragraph: { indent: { left: 720 * (level + 1), hanging: 360 } } },
          })),
        },
      ],
    },
    sections: [{ children: paragraphs(blocks, { lists: 0 }) }],
  });
  return new Uint8Array(await Packer.toBuffer(document));
}
