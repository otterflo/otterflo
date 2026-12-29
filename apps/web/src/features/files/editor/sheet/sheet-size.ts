const count = (value: number, one: string, many: string) => `${value.toLocaleString("en-US")} ${value === 1 ? one : many}`;

/** The line under a table: the rows under its header and the columns, "18 rows · 5 columns". */
export function sizeLabel(rowCount: number, columnCount: number): { rows: string; columns: string } {
  return { rows: count(Math.max(0, rowCount - 1), "row", "rows"), columns: count(columnCount, "column", "columns") };
}
