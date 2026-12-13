import { boardPads } from "./plot.js";
import type { Board } from "../types.js";

/*
 * Excellon drill files: a header (M48) with the tools in millimeters, then each tool's holes with
 * explicit decimal coordinates (absolute, the Gerbers' origin), and M30. Plated holes (vias and
 * plated pads) and non-plated holes (mounting holes without copper) go in separate files, with
 * X2-style comment attributes (`; #@! TF.FileFunction,…`) that fab houses read to tell them apart.
 */

export type HoleKind = "via" | "component";

export interface Hole {
  x: number;
  y: number;
  diameter: number;
  kind: HoleKind;
  plated: boolean;
}

/** Every hole on the board: vias, then the placed parts' drilled pads. */
export function boardHoles(board: Board): Hole[] {
  const holes: Hole[] = board.vias.map((v) => ({ x: v.x, y: v.y, diameter: v.drill, kind: "via", plated: true }));
  for (const p of boardPads(board)) {
    if (p.drill === undefined) continue;
    holes.push({ x: p.x, y: p.y, diameter: p.drill, kind: "component", plated: p.plated && p.layers.length > 0 });
  }
  return holes;
}

const mm = (v: number, places: number) => {
  const r = Number(v.toFixed(places));
  return (Object.is(r, -0) ? 0 : r).toFixed(places);
};

export function writeExcellon(holes: Hole[], plated: boolean, title: string): string {
  const mine = holes.filter((h) => h.plated === plated);
  // One tool per diameter and kind, smallest first.
  const tools = new Map<string, { diameter: number; kind: HoleKind; holes: Hole[] }>();
  for (const h of mine) {
    const key = `${mm(h.diameter, 3)}|${h.kind}`;
    let t = tools.get(key);
    if (!t) tools.set(key, (t = { diameter: Number(mm(h.diameter, 3)), kind: h.kind, holes: [] }));
    t.holes.push(h);
  }
  const ordered = [...tools.values()].sort((a, b) => a.diameter - b.diameter || a.kind.localeCompare(b.kind));
  const lines: string[] = [];
  lines.push("M48");
  lines.push(`; DRILL file, Otterflo PCB: ${title}`);
  lines.push("; FORMAT={-:-/ absolute / metric / decimal}");
  lines.push("; #@! TF.GenerationSoftware,Otterflo,otterflo-pcb");
  lines.push(plated ? "; #@! TF.FileFunction,Plated,1,2,PTH" : "; #@! TF.FileFunction,NonPlated,1,2,NPTH");
  lines.push("FMAT,2");
  lines.push("METRIC");
  ordered.forEach((t, i) => {
    const fn = plated ? (t.kind === "via" ? "Plated,PTH,ViaDrill" : "Plated,PTH,ComponentDrill") : "NonPlated,NPTH,ComponentDrill";
    lines.push(`; #@! TA.AperFunction,${fn}`);
    lines.push(`T${i + 1}C${mm(t.diameter, 3)}`);
  });
  lines.push("%");
  lines.push("G90");
  lines.push("G05");
  ordered.forEach((t, i) => {
    lines.push(`T${i + 1}`);
    const sorted = t.holes.slice().sort((a, b) => b.y - a.y || a.x - b.x);
    for (const h of sorted) lines.push(`X${mm(h.x, 4)}Y${mm(h.y, 4)}`);
  });
  lines.push("M30");
  return lines.join("\n") + "\n";
}
