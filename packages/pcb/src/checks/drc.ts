import { connectivity } from "../connectivity.js";
import { convexOverlap, makeShape, nearestEdgePoint, padShape, pointInPolygon, shapeDistance, shapePolygonEdgeDistance, spotBetween, type Shape } from "../geometry.js";
import type { Board, Check, CopperLayer, Layout, Netlist, Point } from "../types.js";

/*
 * Design rule checks on the compiled board, and the electrical checks that need the layout. One
 * check per problem, each with the spot it is at, so a view can frame it.
 */

const TOL = 1e-4;
const fmt = (v: number) => (Math.round(v * 1000) / 1000).toString();

interface Item {
  key: string;
  kind: "pad" | "track" | "via" | "hole";
  net: string;
  layers: CopperLayer[];
  shape: Shape;
  label: string;
  at: Point;
}

function items(board: Board): Item[] {
  const placed = new Set(board.parts.filter((p) => p.placed).map((p) => p.ref));
  const out: Item[] = [];
  board.pads.forEach((pad, i) => {
    if (!placed.has(pad.ref)) return;
    const label = `${pad.ref} pin ${pad.number}${pad.name && pad.name !== pad.number ? ` (${pad.name})` : ""}`;
    if (!pad.layers.length) {
      // A hole without copper keeps copper on both layers away.
      out.push({ key: `pad:${i}`, kind: "hole", net: `\u0000hole:${i}`, layers: ["top", "bottom"], shape: makeShape([[pad.x, pad.y]], (pad.drill ?? pad.width) / 2), label: `${pad.ref}'s hole`, at: [pad.x, pad.y] });
      return;
    }
    out.push({ key: `pad:${i}`, kind: "pad", net: pad.net ?? `\u0000pad:${i}`, layers: pad.layers, shape: padShape(pad), label, at: [pad.x, pad.y] });
  });
  board.tracks.forEach((t, i) => {
    for (let s = 0; s + 1 < t.points.length; s++) {
      const a = t.points[s]!;
      const b = t.points[s + 1]!;
      out.push({ key: `track:${i}`, kind: "track", net: t.net, layers: [t.layer], shape: makeShape([a, b], t.width / 2), label: `a ${t.net} track`, at: [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2] });
    }
  });
  board.vias.forEach((v, i) => {
    out.push({ key: `via:${i}`, kind: "via", net: v.net, layers: ["top", "bottom"], shape: makeShape([[v.x, v.y]], v.diameter / 2), label: `a ${v.net} via`, at: [v.x, v.y] });
  });
  return out;
}

export function runDrc(board: Board, netlist: Netlist): Check[] {
  const checks: Check[] = [];
  const rules = board.rules;
  const all = items(board);

  // Clearance: a sweep along x, each pair of objects reported once.
  const sorted = all.slice().sort((a, b) => a.shape.box.minX - b.shape.box.minX);
  const seen = new Set<string>();
  for (let i = 0; i < sorted.length; i++) {
    const a = sorted[i]!;
    for (let j = i + 1; j < sorted.length; j++) {
      const b = sorted[j]!;
      if (b.shape.box.minX > a.shape.box.maxX + rules.clearance) break;
      if (a.net === b.net || a.key === b.key) continue;
      const layer = a.layers.find((l) => b.layers.includes(l));
      if (!layer) continue;
      if (b.shape.box.minY > a.shape.box.maxY + rules.clearance || a.shape.box.minY > b.shape.box.maxY + rules.clearance) continue;
      const d = shapeDistance(a.shape, b.shape);
      if (d >= rules.clearance - TOL) continue;
      const pair = a.key < b.key ? `${a.key}|${b.key}` : `${b.key}|${a.key}`;
      if (seen.has(pair)) continue;
      seen.add(pair);
      const [x, y] = spotBetween(a.shape, b.shape);
      const hole = a.kind === "hole" || b.kind === "hole";
      const short = d <= 0 && !hole;
      checks.push({
        id: short ? "drc.short" : "drc.clearance",
        severity: "error",
        message: short
          ? `Short: ${a.label} touches ${b.label} on the ${layer} layer`
          : `Clearance: ${a.label} is ${fmt(Math.max(0, d))}mm from ${b.label} on the ${layer} layer (rule ${fmt(rules.clearance)}mm)`,
        at: { x, y, layer: hole ? undefined : layer, net: a.kind !== "hole" && !a.net.startsWith("\u0000") ? a.net : undefined },
      });
    }
  }

  // Track width.
  board.tracks.forEach((t) => {
    if (t.width < rules.minTrackWidth - TOL) {
      const a = t.points[0]!;
      checks.push({ id: "drc.track-width", severity: "error", message: `Track width: a ${t.net} track is ${fmt(t.width)}mm, under the ${fmt(rules.minTrackWidth)}mm minimum`, at: { x: a[0], y: a[1], layer: t.layer, net: t.net } });
    }
  });

  // Holes.
  board.vias.forEach((v) => {
    if (v.drill < rules.minHole - TOL) {
      checks.push({ id: "drc.hole-size", severity: "error", message: `Hole size: a ${v.net} via's ${fmt(v.drill)}mm drill is under the ${fmt(rules.minHole)}mm minimum`, at: { x: v.x, y: v.y, net: v.net } });
    }
    if ((v.diameter - v.drill) / 2 < 0.1 - TOL) {
      checks.push({ id: "drc.annular-ring", severity: "warning", message: `Annular ring: a ${v.net} via has ${fmt((v.diameter - v.drill) / 2)}mm of copper around its hole (0.1mm or more is safe)`, at: { x: v.x, y: v.y, net: v.net } });
    }
  });
  const placed = new Set(board.parts.filter((p) => p.placed).map((p) => p.ref));
  board.pads.forEach((pad) => {
    if (pad.drill !== undefined && placed.has(pad.ref) && pad.drill < rules.minHole - TOL) {
      checks.push({ id: "drc.hole-size", severity: "error", message: `Hole size: ${pad.ref} pin ${pad.number}'s ${fmt(pad.drill)}mm drill is under the ${fmt(rules.minHole)}mm minimum`, at: { x: pad.x, y: pad.y, ref: pad.ref } });
    }
  });

  // Edge clearance, and copper off the board.
  const reportedEdge = new Set<string>();
  for (const it of all) {
    if (it.kind === "hole" || reportedEdge.has(it.key)) continue;
    const inside = pointInPolygon(it.at, board.outline);
    const d = shapePolygonEdgeDistance(it.shape, board.outline);
    if (!inside) {
      reportedEdge.add(it.key);
      checks.push({ id: "drc.edge-clearance", severity: "error", message: `Edge: ${it.label} is outside the board`, at: { x: it.at[0], y: it.at[1], layer: it.layers[0], net: it.net.startsWith("\u0000") ? undefined : it.net } });
    } else if (d < rules.edgeClearance - TOL) {
      reportedEdge.add(it.key);
      const [ex, ey] = nearestEdgePoint(it.shape, board.outline);
      checks.push({
        id: "drc.edge-clearance",
        severity: "error",
        message: `Edge clearance: ${it.label} is ${fmt(Math.max(0, d))}mm from the board's edge (rule ${fmt(rules.edgeClearance)}mm)`,
        at: { x: ex, y: ey, layer: it.layers[0], net: it.net.startsWith("\u0000") ? undefined : it.net },
      });
    }
  }

  // Parts off the board, and courtyards that overlap.
  const placedParts = board.parts.filter((p) => p.placed);
  for (const p of placedParts) {
    if (!p.courtyard.every((pt) => pointInPolygon(pt, board.outline))) {
      checks.push({ id: "drc.off-board", severity: "error", message: `${p.ref} sits ${p.courtyard.some((pt) => pointInPolygon(pt, board.outline)) ? "partly " : ""}off the board`, at: { x: p.x, y: p.y, ref: p.ref } });
    }
  }
  for (let i = 0; i < placedParts.length; i++) {
    for (let j = i + 1; j < placedParts.length; j++) {
      const a = placedParts[i]!;
      const b = placedParts[j]!;
      const sameSide = a.side === b.side || a.throughHole || b.throughHole;
      if (!sameSide) continue;
      if (a.bbox.minX >= b.bbox.maxX || b.bbox.minX >= a.bbox.maxX || a.bbox.minY >= b.bbox.maxY || b.bbox.minY >= a.bbox.maxY) continue;
      if (convexOverlap(a.courtyard, b.courtyard)) {
        checks.push({ id: "drc.courtyard", severity: "error", message: `Overlap: ${a.ref} and ${b.ref} are too close (their courtyards overlap)`, at: { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2, ref: a.ref } });
      }
    }
  }

  // Keepouts.
  for (const k of board.keepouts) {
    if (k.polygon.length < 3) continue;
    const layers: CopperLayer[] = k.layer === "both" ? ["top", "bottom"] : [k.layer];
    for (const it of all) {
      if (it.kind !== "track" && it.kind !== "via") continue;
      if (it.kind === "via" && !k.vias) continue;
      if (!it.layers.some((l) => layers.includes(l))) continue;
      const inside = pointInPolygon(it.at, k.polygon) || shapePolygonEdgeDistance(it.shape, k.polygon) < 0;
      if (inside) {
        checks.push({ id: "drc.keepout", severity: "error", message: `Keepout: ${it.label} runs through a keepout`, at: { x: it.at[0], y: it.at[1], net: it.net } });
      }
    }
  }

  // Tracks on nets the circuit doesn't have.
  const nets = new Set(netlist.nets.map((n) => n.name));
  const unknown = new Set<string>();
  for (const t of [...board.tracks, ...board.vias]) if (!nets.has(t.net)) unknown.add(t.net);
  for (const net of unknown) {
    const t = board.tracks.find((x) => x.net === net);
    const at = t ? t.points[0]! : ([board.vias.find((v) => v.net === net)!.x, board.vias.find((v) => v.net === net)!.y] as Point);
    checks.push({ id: "drc.unknown-net", severity: "warning", message: `Tracks or vias on net ${net}, which circuit.js doesn't have`, at: { x: at[0], y: at[1], net } });
  }

  // Unrouted connections.
  const padAt = new Map<string, string>();
  for (const pad of board.pads) padAt.set(`${pad.x},${pad.y}`, `${pad.ref}.${pad.name && !/^\d+$/.test(pad.name) ? pad.name : pad.number}`);
  for (const line of connectivity(board).ratsnest) {
    const a = padAt.get(`${line.from[0]},${line.from[1]}`) ?? `(${fmt(line.from[0])}, ${fmt(line.from[1])})`;
    const b = padAt.get(`${line.to[0]},${line.to[1]}`) ?? `(${fmt(line.to[0])}, ${fmt(line.to[1])})`;
    checks.push({
      id: "drc.unrouted",
      severity: "error",
      message: `Unrouted: ${line.net} from ${a} to ${b}`,
      at: { x: (line.from[0] + line.to[0]) / 2, y: (line.from[1] + line.to[1]) / 2, net: line.net },
    });
  }
  return checks;
}

/** Checks that need both the netlist and the layout: unplaced parts, placements of unknown parts. */
export function runLayoutErc(board: Board, netlist: Netlist, layout: Layout): Check[] {
  const checks: Check[] = [];
  for (const p of board.parts) {
    if (!p.placed) checks.push({ id: "erc.unplaced", severity: "error", message: `${p.ref} isn't placed: add it to layout.json's placements`, at: { x: p.x, y: p.y, ref: p.ref } });
  }
  for (const z of board.zones) {
    const [x, y] = z.outline[0] ?? [0, 0];
    checks.push({
      id: "drc.zone-unfilled",
      severity: "info",
      message: `The ${z.net} zone on the ${z.layer} layer is poured only in the fab files: here it's an outline, and ${z.net}'s connections still need tracks`,
      at: { x, y, layer: z.layer, net: z.net },
    });
  }
  const refs = new Set(netlist.parts.map((p) => p.ref));
  for (const ref of Object.keys(layout.placements)) {
    if (!refs.has(ref)) {
      const pl = layout.placements[ref]!;
      checks.push({ id: "erc.unknown-placement", severity: "warning", message: `layout.json places ${ref}, which circuit.js doesn't have`, at: { x: pl.x, y: pl.y } });
    }
  }
  return checks;
}
