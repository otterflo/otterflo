import { bomRows } from "../bom.js";
import { naturalCompare } from "../layout.js";
import type { Board, Netlist } from "../types.js";

/*
 * The assembly files: bom.csv (parts grouped by value, footprint and part number, the same rows as
 * the app's BOM view) and positions.csv (pick and place). Both leave out parts marked do-not-
 * populate; positions also leave out parts that aren't placed yet. RFC 4180 quoting, a header
 * row, LF line ends.
 */

export function csvField(value: string | number): string {
  const s = String(value);
  return /[",\r\n]/.test(s) || /^\s|\s$/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

const row = (fields: (string | number)[]) => fields.map(csvField).join(",");

/** References, Quantity, Value, Footprint, MPN; references listed in full ("R1,R2,R3"). */
export function bomCsv(netlist: Netlist): string {
  const lines = [row(["References", "Quantity", "Value", "Footprint", "MPN"])];
  for (const r of bomRows(netlist)) lines.push(row([r.refs.join(","), r.quantity, r.value, r.footprint, r.mpn]));
  return lines.join("\n") + "\n";
}

const fixed = (v: number, places: number) => {
  const r = Number(v.toFixed(places));
  return (Object.is(r, -0) ? 0 : r).toFixed(places);
};

/**
 * Ref, Value, Footprint, X, Y, Rotation, Side: the part's center in millimeters from the board's
 * bottom-left origin, its rotation in degrees counterclockwise as layout.json has it, and "top" or
 * "bottom".
 */
export function positionsCsv(board: Board, netlist: Netlist): string {
  const dnp = new Set(netlist.parts.filter((p) => p.dnp).map((p) => p.ref));
  const lines = [row(["Ref", "Value", "Footprint", "X", "Y", "Rotation", "Side"])];
  const parts = board.parts.filter((p) => p.placed && !dnp.has(p.ref)).sort((a, b) => naturalCompare(a.ref, b.ref));
  for (const p of parts) lines.push(row([p.ref, p.value ?? "", p.footprint, fixed(p.x, 4), fixed(p.y, 4), fixed(p.rotation, 2), p.side]));
  return lines.join("\n") + "\n";
}
