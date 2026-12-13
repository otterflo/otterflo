import type { Board, Netlist } from "../types.js";
import { bomCsv, positionsCsv } from "./csv.js";
import { boardHoles, writeExcellon } from "./excellon.js";
import { writeGerber, type GerberLayer } from "./gerber.js";
import { copperOps, plotCopper, plotMask, plotOutline, plotPaste, plotSilk } from "./plot.js";
import { zip } from "./zip.js";

/*
 * The fab files for a board: Gerbers (copper, solder mask, silkscreen, paste, outline), Excellon
 * drill files, bom.csv, positions.csv, and a zip of them all. Pure: no I/O and no platform APIs,
 * so the design's sandbox in the browser and the CLI make the same bytes. See README.md beside
 * this file for the names and what each file holds.
 */

export interface FabResult {
  /** File name → bytes, in a fixed order; the zip is last. */
  files: Record<string, Uint8Array>;
  /** Things left out or worth a look (unplaced parts, zones that couldn't pour). */
  warnings: string[];
}

/** A file-name stem from the design's name: "Sensor board" → "Sensor-board". */
export function fileStem(name: string | undefined): string {
  const stem = (name ?? "")
    .trim()
    .replace(/\s+/g, "-")
    .replace(/[^A-Za-z0-9._-]/g, "")
    .replace(/-+/g, "-")
    .replace(/^[-.]+|[-.]+$/g, "");
  return stem || "board";
}

/** The Gerber layers and their files' suffixes (KiCad-style names with Protel extensions). */
export const LAYER_FILES = {
  topCopper: "F_Cu.gtl",
  bottomCopper: "B_Cu.gbl",
  topMask: "F_Mask.gts",
  bottomMask: "B_Mask.gbs",
  topSilk: "F_Silkscreen.gto",
  bottomSilk: "B_Silkscreen.gbo",
  topPaste: "F_Paste.gtp",
  bottomPaste: "B_Paste.gbp",
  outline: "Edge_Cuts.gm1",
  platedDrill: "PTH.drl",
  nonPlatedDrill: "NPTH.drl",
} as const;

export function exportFab(board: Board, netlist: Netlist, options?: { name?: string }): FabResult {
  const stem = fileStem(options?.name);
  const warnings: string[] = [];
  const encoder = new TextEncoder();
  const files: Record<string, Uint8Array> = {};
  const add = (name: string, text: string) => {
    files[name] = encoder.encode(text);
  };

  const unplaced = board.parts.filter((p) => !p.placed).map((p) => p.ref);
  if (unplaced.length) {
    warnings.push(`${unplaced.join(", ")} ${unplaced.length === 1 ? "isn't" : "aren't"} placed: left off the copper, silkscreen and positions.csv (bom.csv still lists ${unplaced.length === 1 ? "it" : "them"})`);
  }

  const layers: [keyof typeof LAYER_FILES, GerberLayer][] = [
    ["topCopper", { fileFunction: "Copper,L1,Top", title: "top copper", ops: copperOps(plotCopper(board, "top", warnings)), objectAttributes: true }],
    ["bottomCopper", { fileFunction: "Copper,L2,Bot", title: "bottom copper", ops: copperOps(plotCopper(board, "bottom", warnings)), objectAttributes: true }],
    ["topMask", { fileFunction: "Soldermask,Top", polarity: "Negative", title: "top solder mask openings", ops: plotMask(board, "top") }],
    ["bottomMask", { fileFunction: "Soldermask,Bot", polarity: "Negative", title: "bottom solder mask openings", ops: plotMask(board, "bottom") }],
    ["topSilk", { fileFunction: "Legend,Top", title: "top silkscreen", ops: plotSilk(board, "top") }],
    ["bottomSilk", { fileFunction: "Legend,Bot", title: "bottom silkscreen", ops: plotSilk(board, "bottom") }],
    ["topPaste", { fileFunction: "Paste,Top", title: "top paste (stencil)", ops: plotPaste(board, netlist, "top") }],
    ["bottomPaste", { fileFunction: "Paste,Bot", title: "bottom paste (stencil)", ops: plotPaste(board, netlist, "bottom") }],
    ["outline", { fileFunction: "Profile,NP", title: "board outline", ops: plotOutline(board) }],
  ];
  for (const [key, layer] of layers) add(`${stem}-${LAYER_FILES[key]}`, writeGerber({ ...layer, title: `${stem}, ${layer.title}` }));

  const holes = boardHoles(board);
  add(`${stem}-${LAYER_FILES.platedDrill}`, writeExcellon(holes, true, `${stem}, plated holes`));
  if (holes.some((h) => !h.plated)) add(`${stem}-${LAYER_FILES.nonPlatedDrill}`, writeExcellon(holes, false, `${stem}, non-plated holes`));

  add("bom.csv", bomCsv(netlist));
  add("positions.csv", positionsCsv(board, netlist));

  files[`${stem}-fab.zip`] = zip({ ...files });
  return { files, warnings };
}
