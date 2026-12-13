import { dist, makeShape, padShape, shapeDistance, type Shape } from "./geometry.js";
import type { Board, CopperLayer, Point, RatsLine } from "./types.js";

/*
 * Which copper of a net touches which: pads, track segments and vias joined where they overlap on
 * a shared layer (vias and through-hole pads join both). The groups of a net that hold pads but
 * don't touch are its missing connections, drawn as the ratsnest: a minimum spanning tree between
 * the groups, each line between their nearest points.
 */

export interface CopperItem {
  kind: "pad" | "track" | "via";
  net: string;
  layers: CopperLayer[];
  shape: Shape;
  /** Board.pads / tracks / vias index. */
  index: number;
  /** Points a ratsnest line may start from. */
  anchors: Point[];
}

/** Every piece of placed copper that belongs to a net. */
export function copperItems(board: Board, placedOnly = true): CopperItem[] {
  const items: CopperItem[] = [];
  const placed = new Set(board.parts.filter((p) => p.placed).map((p) => p.ref));
  board.pads.forEach((pad, index) => {
    if (!pad.net || !pad.layers.length) return;
    if (placedOnly && !placed.has(pad.ref)) return;
    items.push({ kind: "pad", net: pad.net, layers: pad.layers, shape: padShape(pad), index, anchors: [[pad.x, pad.y]] });
  });
  board.tracks.forEach((t, index) => {
    for (let i = 0; i + 1 < t.points.length; i++) {
      items.push({ kind: "track", net: t.net, layers: [t.layer], shape: makeShape([t.points[i]!, t.points[i + 1]!], t.width / 2), index, anchors: [t.points[i]!, t.points[i + 1]!] });
    }
  });
  board.vias.forEach((v, index) => {
    items.push({ kind: "via", net: v.net, layers: ["top", "bottom"], shape: makeShape([[v.x, v.y]], v.diameter / 2), index, anchors: [[v.x, v.y]] });
  });
  return items;
}

function touches(a: CopperItem, b: CopperItem): boolean {
  if (!a.layers.some((l) => b.layers.includes(l))) return false;
  const ab = a.shape.box;
  const bb = b.shape.box;
  if (ab.minX > bb.maxX + 1e-6 || bb.minX > ab.maxX + 1e-6 || ab.minY > bb.maxY + 1e-6 || bb.minY > ab.maxY + 1e-6) return false;
  return shapeDistance(a.shape, b.shape) <= 1e-6;
}

export interface NetGroups {
  net: string;
  /** Groups of item indices (into the items list) that touch. */
  groups: number[][];
}

export function netGroups(items: CopperItem[]): Map<string, NetGroups> {
  const byNet = new Map<string, number[]>();
  items.forEach((it, i) => {
    let l = byNet.get(it.net);
    if (!l) byNet.set(it.net, (l = []));
    l.push(i);
  });
  const out = new Map<string, NetGroups>();
  for (const [net, idx] of byNet) {
    const parent = idx.map((_, i) => i);
    const find = (x: number): number => {
      while (parent[x] !== x) {
        parent[x] = parent[parent[x]!]!;
        x = parent[x]!;
      }
      return x;
    };
    // Segments of one track are one piece.
    for (let i = 0; i < idx.length; i++) {
      for (let j = i + 1; j < idx.length; j++) {
        const a = items[idx[i]!]!;
        const b = items[idx[j]!]!;
        const same = a.kind === "track" && b.kind === "track" && a.index === b.index;
        if (same || touches(a, b)) {
          const ri = find(i);
          const rj = find(j);
          if (ri !== rj) parent[ri] = rj;
        }
      }
    }
    const groups = new Map<number, number[]>();
    idx.forEach((itemIndex, i) => {
      const r = find(i);
      let g = groups.get(r);
      if (!g) groups.set(r, (g = []));
      g.push(itemIndex);
    });
    out.set(net, { net, groups: [...groups.values()] });
  }
  return out;
}

export interface Connectivity {
  ratsnest: RatsLine[];
  /** Connections a net needs (pads − 1, summed). */
  connections: number;
  unrouted: number;
}

/** The ratsnest and counts, from the board's copper. */
export function connectivity(board: Board): Connectivity {
  const items = copperItems(board);
  const groupsByNet = netGroups(items);
  const ratsnest: RatsLine[] = [];
  let connections = 0;
  for (const { net, groups } of groupsByNet.values()) {
    const withPads = groups.filter((g) => g.some((i) => items[i]!.kind === "pad"));
    const padCount = withPads.reduce((s, g) => s + g.filter((i) => items[i]!.kind === "pad").length, 0);
    if (padCount < 2) continue;
    connections += padCount - 1;
    if (withPads.length < 2) continue;
    // Prim's algorithm over the groups, nearest anchors between each pair.
    const anchors = withPads.map((g) => g.flatMap((i) => items[i]!.anchors));
    const inTree = new Set<number>([0]);
    while (inTree.size < withPads.length) {
      let best: { d: number; from: Point; to: Point; g: number } | null = null;
      for (const a of inTree) {
        for (let b = 0; b < withPads.length; b++) {
          if (inTree.has(b)) continue;
          for (const pa of anchors[a]!) {
            for (const pb of anchors[b]!) {
              const d = dist(pa, pb);
              if (!best || d < best.d) best = { d, from: pa, to: pb, g: b };
            }
          }
        }
      }
      if (!best) break;
      inTree.add(best.g);
      ratsnest.push({ net, from: best.from, to: best.to });
    }
  }
  return { ratsnest, connections, unrouted: ratsnest.length };
}
