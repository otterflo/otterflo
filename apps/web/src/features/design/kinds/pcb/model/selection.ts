/** What's selected on a board, shared by the board, the schematic, the panels and the inspector. */
export type PcbSelection = { kind: "part"; ref: string } | { kind: "net"; net: string } | null;

export type PcbTool = "select" | "route";

export const sameSelection = (a: PcbSelection, b: PcbSelection) =>
  a === b || (!!a && !!b && a.kind === b.kind && (a.kind === "part" ? a.ref === (b as { ref: string }).ref : a.net === (b as { net: string }).net));

/** What is picked, as a message says it: "R3, 10k", "GND". */
export function pickedPart(selection: NonNullable<PcbSelection>, parts: readonly { ref: string; value?: string }[]): { kind: string; id: string; label: string } {
  if (selection.kind === "net") return { kind: "net", id: selection.net, label: selection.net };
  const value = parts.find((part) => part.ref === selection.ref)?.value;
  return { kind: "component", id: selection.ref, label: value ? `${selection.ref}, ${value}` : selection.ref };
}

/** The grids parts snap to, in millimeters. */
export const GRIDS = [0.1, 0.25, 0.5] as const;
