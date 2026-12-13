import { naturalCompare } from "./layout.js";
import type { Netlist } from "./types.js";

/*
 * The bill of materials: parts grouped by value, footprint and part number, references in natural
 * order (R2 before R10). The BOM view and bom.csv share it.
 */

export interface BomRow {
  refs: string[];
  value: string;
  footprint: string;
  mpn: string;
  description: string;
  quantity: number;
  /** Do not populate: listed for the record, never ordered or placed. */
  dnp: boolean;
}

export function bomRows(netlist: Netlist, options: { includeDnp?: boolean } = {}): BomRow[] {
  const groups = new Map<string, BomRow>();
  for (const p of netlist.parts) {
    const dnp = !!p.dnp;
    if (dnp && !options.includeDnp) continue;
    const key = JSON.stringify([p.value ?? "", p.footprint, p.mpn ?? "", dnp]);
    let row = groups.get(key);
    if (!row) {
      row = { refs: [], value: p.value ?? "", footprint: p.footprint, mpn: p.mpn ?? "", description: p.description ?? "", quantity: 0, dnp };
      groups.set(key, row);
    }
    row.refs.push(p.ref);
    row.quantity++;
  }
  const rows = [...groups.values()];
  for (const r of rows) r.refs.sort(naturalCompare);
  return rows.sort((a, b) => Number(a.dnp) - Number(b.dnp) || naturalCompare(a.refs[0]!, b.refs[0]!));
}

/** A reference list folded into ranges: R1, R2, R3, R5 → "R1–R3, R5". */
export function refRanges(refs: string[], dash = "–"): string {
  const parsed = refs.map((r) => {
    const m = /^([A-Za-z_]+)(\d+)$/.exec(r);
    return m ? { prefix: m[1]!, n: Number(m[2]), ref: r } : { prefix: r, n: NaN, ref: r };
  });
  const out: string[] = [];
  for (let i = 0; i < parsed.length; ) {
    let j = i;
    while (j + 1 < parsed.length && parsed[j + 1]!.prefix === parsed[i]!.prefix && parsed[j + 1]!.n === parsed[j]!.n + 1) j++;
    if (j - i >= 2) out.push(`${parsed[i]!.ref}${dash}${parsed[j]!.ref}`);
    else for (let k = i; k <= j; k++) out.push(parsed[k]!.ref);
    i = j + 1;
  }
  return out.join(", ");
}
