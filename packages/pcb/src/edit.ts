import { normalizeAngle } from "./geometry.js";
import type { Board, Layout, Placement, Rules, Side } from "./types.js";

/*
 * Edits to layout.json that the board view makes (drag, rotate, flip, board setup). Each returns a
 * new Layout and leaves the one it was given alone; write it with serializeLayout.
 */

const snap = (v: number, grid?: number) => (grid && grid > 0 ? Math.round(v / grid) * grid : v);
const r3 = (v: number) => Math.round(v * 1000) / 1000;

/** Places (or moves) a part. `grid` snaps x and y to it (0.1 or 0.5mm in the view). */
export function placePart(layout: Layout, ref: string, placement: Partial<Placement>, options: { grid?: number } = {}): Layout {
  const current = layout.placements[ref];
  const next: Placement = { ...(current ?? { x: 0, y: 0 }), ...placement };
  next.x = r3(snap(next.x, options.grid));
  next.y = r3(snap(next.y, options.grid));
  next.rotation = normalizeAngle(next.rotation ?? 0);
  next.side = next.side ?? "top";
  return { ...layout, placements: { ...layout.placements, [ref]: next } };
}

/** Turns a part `by` degrees counterclockwise (90 by default) about its center. */
export function rotatePart(layout: Layout, ref: string, by = 90): Layout {
  const p = layout.placements[ref];
  if (!p) return layout;
  return placePart(layout, ref, { rotation: normalizeAngle((p.rotation ?? 0) + by) });
}

/** Moves a part to the other side of the board. */
export function flipPart(layout: Layout, ref: string): Layout {
  const p = layout.placements[ref];
  if (!p) return layout;
  const side: Side = p.side === "bottom" ? "top" : "bottom";
  return placePart(layout, ref, { side });
}

/** Removes a part's placement, making it unplaced. */
export function unplacePart(layout: Layout, ref: string): Layout {
  if (!layout.placements[ref]) return layout;
  const placements = { ...layout.placements };
  delete placements[ref];
  return { ...layout, placements };
}

/** Removes the tracks and vias that aren't locked: of the given nets, or all of them. */
export function clearRoutes(layout: Layout, nets?: Iterable<string>): Layout {
  const only = nets ? new Set(nets) : null;
  const keep = (net: string, locked?: boolean) => locked || (only !== null && !only.has(net));
  return { ...layout, tracks: layout.tracks.filter((t) => keep(t.net, t.locked)), vias: layout.vias.filter((v) => keep(v.net, v.locked)) };
}

/** The nets on a part's pads. */
export function netsOfPart(board: Board, ref: string): string[] {
  return [...new Set(board.pads.filter((p) => p.ref === ref && p.net).map((p) => p.net!))];
}

/** Removes the unlocked tracks and vias of every net on a part: what moving it leaves wrong. */
export function unroutePart(layout: Layout, board: Board, ref: string): Layout {
  return clearRoutes(layout, netsOfPart(board, ref));
}

/** Changes rules (board setup). */
export function setRules(layout: Layout, rules: Partial<Rules>): Layout {
  return { ...layout, rules: { ...layout.rules, ...rules, netWidths: { ...layout.rules.netWidths, ...(rules.netWidths ?? {}) } } };
}

/** Changes the board's size (a rectangle), keeping its corner radius unless given. */
export function setBoardSize(layout: Layout, width: number, height: number, cornerRadius?: number): Layout {
  const was = Array.isArray(layout.board.outline) ? undefined : layout.board.outline.cornerRadius;
  return { ...layout, board: { ...layout.board, outline: { width: r3(width), height: r3(height), cornerRadius: cornerRadius ?? was ?? 0 } } };
}

/** Changes the board's thickness (mm). */
export function setThickness(layout: Layout, thickness: number): Layout {
  return { ...layout, board: { ...layout.board, thickness } };
}
