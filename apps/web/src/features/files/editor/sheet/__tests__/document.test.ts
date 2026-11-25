import { describe, expect, it } from "vitest";
import { parseDelimited, scanDelimited } from "../../../delimited";
import {
  columnCount,
  compareCells,
  deleteColumn,
  deleteRows,
  duplicateRow,
  insertColumn,
  insertRows,
  readSheet,
  reorderRows,
  rowText,
  setCells,
  sortedOrder,
  writeSheet,
  type Delimiter,
} from "../document";
import { countRows } from "../limits";

/*
 * The fidelity corpus: files the table must write back byte for byte when nothing is edited, and
 * change only the edited row's bytes when one cell is.
 */
const BOM = "﻿";
const CORPUS: Array<{ name: string; text: string; delimiter?: Delimiter }> = [
  { name: "plain, LF, final line break", text: "name,company,stage\nElena Petrova,Harbor & Vine,Proposal\nFarah Siddiqui,Copperleaf Clinic,Lead\n" },
  { name: "CRLF", text: "name,stage\r\nGus Whitman,Qualified\r\nHana Sato,Lost\r\n" },
  { name: "no final line break", text: "name,stage\nIvan Kovac,Proposal\nJade Moreau,Won" },
  { name: "a byte order mark", text: `${BOM}name,value\nKofi Mensah,2100\n` },
  {
    name: "quoted cells with commas, quotes and line breaks",
    text: 'name,note\n"Saltmarsh Coffee, Ltd","said ""call back"" on Friday"\nLena Fischer,"two\nlines"\n"Pinegrove Dental","three\r\nlines, CRLF"\n',
  },
  { name: "empty fields", text: "a,b,c\n,,\n1,,3\n,2,\n" },
  { name: "ragged rows", text: "a,b,c,d\n1,2\n1,2,3,4,5\n\nx\n" },
  { name: "blank lines and a blank last line", text: "a,b\n\n1,2\n\n" },
  { name: "mixed line breaks", text: "a,b\r\n1,2\n3,4\r5,6\r\n" },
  { name: "quote all", text: '"name","stage"\n"Mateo Silva","Proposal"\n"Nora Quinn",""\n' },
  { name: "quotes inside an unquoted cell", text: 'name,note\nOmar Haddad,5" pipe\nPia Lund,a "quoted" word\n' },
  { name: "spaces kept as written", text: "name , stage\n Quinn Avery , Lead \n" },
  { name: "an unclosed quote at the end", text: 'a,b\n1,"never closed\n2,3\n' },
  { name: "lone CR line breaks", text: "a,b\r1,2\r" },
  { name: "TSV", text: "name\tcompany\tvalue\nRosa Delgado\tWestbrook Auto\t8400\nSami Virtanen\t\"Kettle\tCrumb\"\t1950\n", delimiter: "\t" },
  { name: "TSV with CRLF, BOM and no final line break", text: `${BOM}a\tb\r\n1\t2\r\n3\t`, delimiter: "\t" },
  { name: "a single empty quoted cell on the last line", text: 'a\n""' },
  { name: "empty", text: "" },
  { name: "only a byte order mark", text: BOM },
  { name: "only a line break", text: "\n" },
];

/** The rows whose bytes differ between two texts, by splitting each on its row spans. */
function changedRows(before: string, after: string, delimiter: Delimiter): number[] {
  const a = readSheet(before, delimiter).rows.map((row) => row.raw);
  const b = readSheet(after, delimiter).rows.map((row) => row.raw);
  const changed: number[] = [];
  for (let i = 0; i < Math.max(a.length, b.length); i++) if (a[i] !== b[i]) changed.push(i);
  return changed;
}

describe("readSheet and writeSheet", () => {
  for (const { name, text, delimiter = "," } of CORPUS) {
    it(`writes back ${name} byte for byte`, () => {
      const doc = readSheet(text, delimiter);
      expect(writeSheet(doc)).toBe(text);
      // Its rows are the rows everyone else reads (the review diff, the XLSX path's parser).
      expect(doc.rows.map((row) => row.cells)).toEqual(parseDelimited(text, delimiter));
      expect(countRows(text, delimiter)).toBe(doc.rows.length);
    });
  }

  for (const { name, text, delimiter = "," } of CORPUS) {
    const rows = readSheet(text, delimiter).rows;
    if (rows.length < 2) continue;
    it(`changes only the edited row in ${name}`, () => {
      const doc = readSheet(text, delimiter);
      const row = 1;
      const edited = setCells(doc, [{ row, column: 0, value: "Edited, \"by\" hand" }]);
      const after = writeSheet(edited);
      expect(after).not.toBe(text);
      expect(changedRows(text, after, delimiter)).toEqual([row]);
      expect(parseDelimited(after, delimiter)[row]![0]).toBe('Edited, "by" hand');
      // Every byte before and after the row is the same.
      const span = scanDelimited(text, delimiter)[row]!;
      expect(after).toBe(text.slice(0, span.start) + rowText(edited.rows[row]!, edited.style) + text.slice(span.end));
    });
  }

  it("keeps the file's quoting when it writes an edited row", () => {
    const text = 'id,"name",note\n1,"Tara Nolan",plain\n2,Uma Patel,"x"\n';
    const doc = setCells(readSheet(text, ","), [
      { row: 1, column: 2, value: "now, with a comma" },
      { row: 2, column: 0, value: "3" },
    ]);
    expect(writeSheet(doc)).toBe('id,"name",note\n1,"Tara Nolan","now, with a comma"\n3,Uma Patel,"x"\n');
  });

  it("quotes new cells in a quote-all file", () => {
    const doc = readSheet('"a","b"\n"1","2"\n', ",");
    expect(doc.style.quoteAll).toBe(true);
    expect(writeSheet(insertRows(doc, 2))).toBe('"a","b"\n"1","2"\n"",""\n');
    expect(writeSheet(setCells(doc, [{ row: 1, column: 2, value: "3" }]))).toBe('"a","b"\n"1","2","3"\n');
  });

  it("writes new rows with the file's line break, and keeps a missing final line break missing", () => {
    expect(writeSheet(insertRows(readSheet("a,b\r\n1,2\r\n", ","), 2))).toBe("a,b\r\n1,2\r\n,\r\n");
    expect(writeSheet(insertRows(readSheet("a,b\n1,2", ","), 2))).toBe("a,b\n1,2\n,");
    expect(writeSheet(insertRows(readSheet("a,b\n1,2", ","), 1))).toBe("a,b\n,\n1,2");
  });

  it("does nothing when a cell is set to what it holds", () => {
    const doc = readSheet("a,b\n1,2\n", ",");
    expect(setCells(doc, [{ row: 1, column: 1, value: "2" }])).toBe(doc);
    expect(setCells(doc, [{ row: 1, column: 5, value: "" }])).toBe(doc);
    expect(setCells(doc, [{ row: 9, column: 0, value: "" }])).toBe(doc);
  });

  it("pads a short row to reach a cell, and adds rows past the end", () => {
    const doc = readSheet("a,b,c\n1\n", ",");
    expect(writeSheet(setCells(doc, [{ row: 1, column: 2, value: "3" }]))).toBe("a,b,c\n1,,3\n");
    expect(writeSheet(setCells(doc, [{ row: 3, column: 1, value: "x" }]))).toBe("a,b,c\n1\n,,\n,x,\n");
  });

  it("turns a blank line into a row when it gets a value, and keeps an emptied lone cell as a row", () => {
    const doc = readSheet("a,b\n\n1,2\n", ",");
    expect(writeSheet(setCells(doc, [{ row: 1, column: 1, value: "x" }]))).toBe("a,b\n,x\n1,2\n");
    const single = readSheet("name\nVictor Hale\n", ",");
    expect(writeSheet(setCells(single, [{ row: 1, column: 0, value: "" }]))).toBe('name\n""\n');
  });
});

describe("row and column edits", () => {
  const text = "name,stage,value\nWren Castillo,Lead,2600\nYusuf Arslan,Lead\nZoe Hartley,Won,900\n";

  it("duplicates a row exactly as it was written", () => {
    const quoted = readSheet('a,b\n"x, y",2\n', ",");
    expect(writeSheet(duplicateRow(quoted, 1))).toBe('a,b\n"x, y",2\n"x, y",2\n');
  });

  it("deletes rows, keeping the others' bytes", () => {
    expect(writeSheet(deleteRows(readSheet(text, ","), [2]))).toBe("name,stage,value\nWren Castillo,Lead,2600\nZoe Hartley,Won,900\n");
    // Deleting the last row of a file without a final line break leaves none.
    expect(writeSheet(deleteRows(readSheet("a\nb\nc", ","), [2]))).toBe("a\nb");
  });

  it("inserts a column, shifting only rows that reach it", () => {
    const doc = readSheet(text, ",");
    expect(writeSheet(insertColumn(doc, 1))).toBe("name,,stage,value\nWren Castillo,,Lead,2600\nYusuf Arslan,,Lead\nZoe Hartley,,Won,900\n");
    // Past the short row's end: it stays as it is.
    expect(writeSheet(insertColumn(doc, 2))).toBe("name,stage,,value\nWren Castillo,Lead,,2600\nYusuf Arslan,Lead\nZoe Hartley,Won,,900\n");
    // A new last column only adds a header cell.
    expect(writeSheet(insertColumn(doc, 3))).toBe("name,stage,value,\nWren Castillo,Lead,2600\nYusuf Arslan,Lead\nZoe Hartley,Won,900\n");
    expect(columnCount(insertColumn(doc, 3))).toBe(4);
  });

  it("deletes a column, leaving rows too short to have it", () => {
    expect(writeSheet(deleteColumn(readSheet(text, ","), 2))).toBe("name,stage\nWren Castillo,Lead\nYusuf Arslan,Lead\nZoe Hartley,Won\n");
    expect(writeSheet(deleteColumn(readSheet("a\nb\n", ","), 0))).toBe("\n\n");
  });

  it("reorders rows without rewriting them", () => {
    const doc = readSheet('h\r\n"b"\r\na\r\nc', ",");
    expect(writeSheet(reorderRows(doc, [0, 2, 1, 3]))).toBe('h\r\na\r\n"b"\r\nc');
    // The old last row, which had no line break, gets the file's when it moves up.
    expect(writeSheet(reorderRows(doc, [0, 3, 1, 2]))).toBe('h\r\nc\r\n"b"\r\na');
  });
});

describe("sorting", () => {
  it("compares numbers as numbers and text in order", () => {
    expect(compareCells("9", "10")).toBeLessThan(0);
    expect(compareCells("15,000", "9200")).toBeGreaterThan(0);
    expect(compareCells("apple", "Banana")).toBeLessThan(0);
    expect(compareCells("item 2", "item 10")).toBeLessThan(0);
  });

  it("keeps the header first, empties last, and ties in file order", () => {
    const doc = readSheet("name,value\nb,3\na,\nc,1\nd,3\n", ",");
    expect(sortedOrder(doc, 1, "asc")).toEqual([0, 3, 1, 4, 2]);
    expect(sortedOrder(doc, 1, "desc")).toEqual([0, 1, 4, 3, 2]);
    expect(sortedOrder(doc, 0, "desc")).toEqual([0, 4, 3, 1, 2]);
  });
});
