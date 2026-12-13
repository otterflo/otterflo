import { geometry, padPolygon, type Board, type BoardPad, type BoardPart, type BoardTrack, type BoardVia, type Point } from "@otterflo/pcb";

/*
 * What's under the pointer on the board, in millimeters. Parts by their courtyard (the smallest
 * first, so a resistor beside a chip wins), pads by their copper, tracks and vias within a few
 * pixels (`slop`, in millimeters at the current zoom).
 */

export interface Visible {
  top: boolean;
  bottom: boolean;
}

const area = (b: { minX: number; minY: number; maxX: number; maxY: number }) => (b.maxX - b.minX) * (b.maxY - b.minY);

const sideVisible = (side: "top" | "bottom", visible: Visible) => (side === "top" ? visible.top : visible.bottom);

export function partAt(board: Board, point: Point, visible: Visible = { top: true, bottom: true }): BoardPart | null {
  const hits = board.parts.filter((p) => (p.placed ? sideVisible(p.side, visible) : true) && geometry.pointInPolygon(point, p.courtyard));
  if (!hits.length) return null;
  // Parts on the top side over those on the bottom, then the smallest.
  hits.sort((a, b) => Number(a.side === "bottom") - Number(b.side === "bottom") || area(a.bbox) - area(b.bbox));
  return hits[0]!;
}

export function padAt(board: Board, point: Point, slop = 0): BoardPad | null {
  for (const pad of board.pads) {
    if (!pad.layers.length) continue;
    if (geometry.pointInPolygon(point, padPolygon(pad, slop))) return pad;
  }
  return null;
}

export function trackAt(board: Board, point: Point, slop: number, visible: Visible = { top: true, bottom: true }): BoardTrack | null {
  let best: BoardTrack | null = null;
  let bestDistance = Infinity;
  for (const t of board.tracks) {
    if (!sideVisible(t.layer, visible)) continue;
    for (let i = 1; i < t.points.length; i++) {
      const d = geometry.pointSegmentDistance(point, t.points[i - 1]!, t.points[i]!) - t.width / 2;
      if (d <= slop && d < bestDistance) {
        best = t;
        bestDistance = d;
      }
    }
  }
  return best;
}

export function viaAt(board: Board, point: Point, slop: number): BoardVia | null {
  return board.vias.find((v) => Math.hypot(v.x - point[0], v.y - point[1]) <= v.diameter / 2 + slop) ?? null;
}

/** The copper a hand-drawn track can start from or end on: a pad, a via or a track of a net. */
export function copperAt(board: Board, point: Point, slop: number, layer: "top" | "bottom"): { net: string; at: Point } | null {
  const via = viaAt(board, point, slop);
  if (via) return { net: via.net, at: [via.x, via.y] };
  for (const pad of board.pads) {
    if (!pad.net || !pad.layers.includes(layer)) continue;
    if (geometry.pointInPolygon(point, padPolygon(pad, slop))) return { net: pad.net, at: [pad.x, pad.y] };
  }
  const track = trackAt(board, point, slop, { top: layer === "top", bottom: layer === "bottom" });
  if (track) return { net: track.net, at: point };
  return null;
}
