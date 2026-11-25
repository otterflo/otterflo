import { describe, expect, it } from "vitest";
import { MAX_EDITABLE_BYTES, MAX_TABLE_BYTES, maxEditableBytes } from "../../../file-kinds";
import { formatClipboard, parseClipboard } from "../clipboard";
import { columnWidth, numericColumns, pageRows, rowTop, scrollLeftFor, scrollTopFor, visibleRows } from "../layout";
import { countRows, formatSize, isTooBig, tableLimits, utf8Length } from "../limits";
import { cellName, clampSelection, inRange, rangeOf, rangeSize } from "../selection";

describe("clipboard", () => {
  it("copies tab-separated text, quoting cells with tabs, line breaks or quotes", () => {
    expect(formatClipboard([["a", "b c"], ["two\nlines", 'say "hi"']])).toBe('a\tb c\n"two\nlines"\t"say ""hi"""');
  });

  it("pastes Excel's and Google Sheets' tab-separated text, without a row for the last line break", () => {
    expect(parseClipboard("Riverbend Fitness\tProposal\r\nAshford Accounting\tLead\r\n")).toEqual([
      ["Riverbend Fitness", "Proposal"],
      ["Ashford Accounting", "Lead"],
    ]);
    expect(parseClipboard('a\t"two\nlines"\nb\t')).toEqual([
      ["a", "two\nlines"],
      ["b", ""],
    ]);
    // Short rows are padded so the block is a rectangle.
    expect(parseClipboard("a\tb\tc\nd")).toEqual([
      ["a", "b", "c"],
      ["d", "", ""],
    ]);
  });

  it("pastes CSV when every line splits into the same cells, and plain text as it is", () => {
    expect(parseClipboard("name,value\nKofi Mensah,2100")).toEqual([
      ["name", "value"],
      ["Kofi Mensah", "2100"],
    ]);
    expect(parseClipboard("Hello, world")).toEqual([["Hello, world"]]);
    expect(parseClipboard('"quoted" text')).toEqual([['"quoted" text']]);
    expect(parseClipboard("one, two\nthree")).toEqual([["one, two"], ["three"]]);
    expect(parseClipboard("")).toEqual([]);
  });

  it("round-trips its own copies", () => {
    const cells = [["a", "b\tc"], ['"', "x\r\ny"]];
    expect(parseClipboard(formatClipboard(cells))).toEqual(cells);
  });
});

describe("selection", () => {
  it("names cells and normalizes ranges", () => {
    expect(cellName({ row: 13, column: 1 })).toBe("B14");
    const range = rangeOf({ anchor: { row: 24, column: 4 }, focus: { row: 13, column: 1 } });
    expect(range).toEqual({ top: 13, left: 1, bottom: 24, right: 4 });
    expect(rangeSize(range)).toEqual({ columns: 4, rows: 12 });
    expect(inRange(range, 13, 4)).toBe(true);
    expect(inRange(range, 12, 4)).toBe(false);
  });

  it("clamps a selection into a smaller table", () => {
    expect(clampSelection({ anchor: { row: 9, column: 9 }, focus: { row: 2, column: 2 } }, { rows: 4, columns: 3 })).toEqual({
      anchor: { row: 3, column: 2 },
      focus: { row: 2, column: 2 },
    });
    expect(clampSelection({ anchor: { row: 0, column: 0 }, focus: { row: 0, column: 0 } }, { rows: 0, columns: 0 })).toBeNull();
  });
});

describe("layout", () => {
  it("draws only the rows in view, plus some either side", () => {
    expect(visibleRows(0, 600, 50_000, 0)).toEqual({ first: 1, last: 21 });
    expect(visibleRows(28 * 1000, 600, 50_000, 5)).toEqual({ first: 995, last: 1026 });
    expect(visibleRows(0, 600, 3)).toEqual({ first: 1, last: 2 });
    expect(visibleRows(0, 600, 1)).toEqual({ first: 1, last: 0 });
  });

  it("scrolls a row clear of the sticky letters and header row", () => {
    // Row 1 sits right under the header row: in view at the top.
    expect(scrollTopFor(1, 0, 600)).toBeNull();
    expect(scrollTopFor(40, 0, 600)).toBe(rowTop(40) + 28 - 600);
    expect(scrollTopFor(5, 1000, 600)).toBe(rowTop(5) - 22 - 28);
    expect(scrollTopFor(0, 1000, 600)).toBeNull();
    expect(pageRows(600)).toBe(18);
  });

  it("scrolls a column clear of the row numbers", () => {
    const widths = [150, 172, 104, 96, 92];
    expect(scrollLeftFor(0, widths, 0, 400)).toBeNull();
    expect(scrollLeftFor(4, widths, 0, 400)).toBe(32 + 150 + 172 + 104 + 96 + 92 - 400);
    expect(scrollLeftFor(0, widths, 100, 400)).toBe(0);
  });

  it("aligns numeric columns right and sizes columns to their text", () => {
    const rows = [["name", "value", "note"], ["Elena Petrova", "9,200", ""], ["Farah Siddiqui", "3600", "12 seats"], ["Gus", "", "n/a"]];
    expect(numericColumns((index) => rows[index], rows.length, 3)).toEqual(new Set([1]));
    expect(columnWidth((index) => rows[index], rows.length, 0, false)).toBe(Math.round(14 * 7.6 + 24));
    expect(columnWidth((index) => [["x".repeat(500)]][index], 1, 0, false)).toBe(280);
    expect(columnWidth(() => [""], 1, 0, false)).toBe(60);
  });
});

describe("limits", () => {
  it("counts rows the way the table reads them", () => {
    expect(countRows('a\n"b\nc"\nd', ",")).toBe(3);
    expect(countRows("a\r\nb\r\n", ",")).toBe(2);
    expect(countRows("", ",")).toBe(0);
  });

  it("measures UTF-8 bytes", () => {
    expect(utf8Length("abc")).toBe(3);
    expect(utf8Length("é")).toBe(2);
    expect(utf8Length("€")).toBe(3);
    expect(utf8Length("😀")).toBe(4);
  });

  it("opens a table read-only over 50,000 rows or 10 MB", () => {
    const rows = `name\n${"x\n".repeat(50_000)}`;
    expect(tableLimits(rows, ",")).toMatchObject({ rows: 50_001, tooManyRows: true, tooManyBytes: false });
    expect(isTooBig(tableLimits("name\nx\n", ","))).toBe(false);
    expect(formatSize(24 * 1024 * 1024)).toBe("24 MB");
  });

  it("lets CSV and TSV be edited up to 10 MB, other text up to 2 MB", () => {
    expect(maxEditableBytes("csv")).toBe(MAX_TABLE_BYTES);
    expect(maxEditableBytes("tsv")).toBe(10 * 1024 * 1024);
    expect(maxEditableBytes("markdown")).toBe(MAX_EDITABLE_BYTES);
    expect(maxEditableBytes("text")).toBe(2 * 1024 * 1024);
  });
});
