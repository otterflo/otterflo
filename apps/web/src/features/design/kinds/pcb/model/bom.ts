import { bomRows, refRanges, type Netlist } from "@otterflo/pcb";

/*
 * The BOM view's rows: @otterflo/pcb's grouping (value + footprint + MPN, no DNP parts), with the
 * references folded into ranges, and the same rows as CSV for the clipboard.
 */

export interface BomTableRow {
  key: string;
  refs: string[];
  /** "R1–R3, R5". */
  refsLabel: string;
  quantity: number;
  value: string;
  footprint: string;
  mpn: string;
  description: string;
}

export function bomTable(netlist: Netlist): BomTableRow[] {
  return bomRows(netlist).map((row) => ({
    key: row.refs.join(","),
    refs: row.refs,
    refsLabel: refRanges(row.refs),
    quantity: row.quantity,
    value: row.value,
    footprint: row.footprint,
    mpn: row.mpn,
    description: row.description,
  }));
}

/** Parts left off the BOM (do not populate): mounting holes and test points by default. */
export function notPopulated(netlist: Netlist): string[] {
  return netlist.parts.filter((p) => p.dnp).map((p) => p.ref);
}

const cell = (value: string | number) => {
  const text = String(value);
  return /[",\n\r]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
};

export function bomCsv(rows: BomTableRow[]): string {
  const lines = [["References", "Quantity", "Value", "Footprint", "MPN", "Description"].join(",")];
  for (const r of rows) lines.push([r.refs.join(" "), r.quantity, r.value, r.footprint, r.mpn, r.description].map(cell).join(","));
  return `${lines.join("\n")}\n`;
}
