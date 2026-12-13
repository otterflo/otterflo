/** What's selected on a board, shared by the board, the schematic, the panels and the inspector. */
export type PcbSelection = { kind: "part"; ref: string } | { kind: "net"; net: string } | null;

export type PcbTool = "select" | "route";

export const sameSelection = (a: PcbSelection, b: PcbSelection) =>
  a === b || (!!a && !!b && a.kind === b.kind && (a.kind === "part" ? a.ref === (b as { ref: string }).ref : a.net === (b as { net: string }).net));

/** The grids parts snap to, in millimeters. */
export const GRIDS = [0.1, 0.25, 0.5] as const;
