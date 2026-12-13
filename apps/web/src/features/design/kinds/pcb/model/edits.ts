import {
  flipPart,
  parseLayout,
  placePart,
  rotatePart,
  serializeLayout,
  setBoardSize,
  setRules,
  setThickness,
  type CopperLayer,
  type Layout,
  type LayoutTrack,
  type Placement,
  type Point,
} from "@otterflo/pcb";
import { snap } from "./viewport";

/*
 * What the board view writes to layout.json: each edit reads the file's text, changes it with
 * @otterflo/pcb's layout edits (they keep keys they don't know) and writes the text back with its
 * serializer, so the view, the router and agents all write the same format. A layout.json that
 * doesn't parse is never written over: the edit returns null.
 */

/** The layout, or null when layout.json doesn't parse (the build error says why). */
export function readLayout(text: string | undefined): Layout | null {
  try {
    return parseLayout(text ?? "");
  } catch {
    return null;
  }
}

/** Applies `change` to layout.json's text; null when the file doesn't parse or nothing changed. */
function edit(text: string | undefined, change: (layout: Layout) => Layout): string | null {
  const layout = readLayout(text);
  if (!layout) return null;
  const next = change(layout);
  return next === layout ? null : serializeLayout(next);
}

/** Where a dragged part lands: its start plus the pointer's travel, snapped to the grid. */
export function dragTarget(origin: Point, from: Point, to: Point, grid: number | null): Point {
  return [snap(origin[0] + to[0] - from[0], grid), snap(origin[1] + to[1] - from[1], grid)];
}

/** Moves (or places) a part, snapping to the grid when given. */
export function movePart(text: string | undefined, ref: string, at: Point, grid: number | null): string | null {
  return edit(text, (layout) => placePart(layout, ref, { x: at[0], y: at[1] }, { grid: grid ?? undefined }));
}

/** Turns a part 90° counterclockwise (R). */
export function rotate(text: string | undefined, ref: string, by = 90): string | null {
  return edit(text, (layout) => rotatePart(layout, ref, by));
}

/** Moves a part to the other side (F). */
export function flip(text: string | undefined, ref: string): string | null {
  return edit(text, (layout) => flipPart(layout, ref));
}

/** One of the inspector's placement fields. */
export function setPlacement(text: string | undefined, ref: string, change: Partial<Pick<Placement, "x" | "y" | "rotation" | "side">>, place?: Point): string | null {
  return edit(text, (layout) => {
    // An unplaced part is placed where the board shows it, then changed.
    const base = layout.placements[ref] || !place ? layout : placePart(layout, ref, { x: place[0], y: place[1] });
    return placePart(base, ref, change);
  });
}

export interface BoardSetupChange {
  width?: number;
  height?: number;
  thickness?: number;
  clearance?: number;
  trackWidth?: number;
}

/** Board setup (nothing selected): size, thickness and the two rules people change most. */
export function setBoardSetup(text: string | undefined, change: BoardSetupChange): string | null {
  return edit(text, (layout) => {
    let next = layout;
    if (change.width !== undefined || change.height !== undefined) {
      const outline = layout.board.outline;
      if (Array.isArray(outline)) return layout;
      next = setBoardSize(next, change.width ?? outline.width, change.height ?? outline.height);
    }
    if (change.thickness !== undefined) next = setThickness(next, change.thickness);
    const rules: Partial<Layout["rules"]> = {};
    if (change.clearance !== undefined) rules.clearance = change.clearance;
    if (change.trackWidth !== undefined) rules.trackWidth = change.trackWidth;
    if (Object.keys(rules).length) next = setRules(next, rules);
    return next;
  });
}

/** A track drawn by hand (the Route tool). */
export function addTrack(text: string | undefined, track: { net: string; layer: CopperLayer; width?: number; points: Point[] }, via?: { net: string; x: number; y: number }): string | null {
  return edit(text, (layout) => {
    const tracks: LayoutTrack[] = track.points.length >= 2 ? [...layout.tracks, { net: track.net, layer: track.layer, ...(track.width ? { width: track.width } : {}), points: track.points }] : layout.tracks;
    const vias = via ? [...layout.vias, { net: via.net, x: via.x, y: via.y }] : layout.vias;
    return { ...layout, tracks, vias };
  });
}

/** The 45° rule for hand-drawn tracks: the pointer's direction snapped to the nearest eighth turn. */
export function constrain45(from: Point, to: Point): Point {
  const dx = to[0] - from[0];
  const dy = to[1] - from[1];
  const length = Math.hypot(dx, dy);
  if (length < 1e-9) return from;
  const angle = Math.round(Math.atan2(dy, dx) / (Math.PI / 4)) * (Math.PI / 4);
  const ux = Math.round(Math.cos(angle) * 1e9) / 1e9;
  const uy = Math.round(Math.sin(angle) * 1e9) / 1e9;
  // The pointer's projection on that direction.
  const along = dx * ux + dy * uy;
  const r = (v: number) => Math.round(v * 1000) / 1000;
  return [r(from[0] + ux * along), r(from[1] + uy * along)];
}
