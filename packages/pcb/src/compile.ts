import { connectivity } from "./connectivity.js";
import { findFootprint } from "./footprints/library.js";
import { boxOf, normalizeAngle, outlinePolygon, partTransform, rectPolygon } from "./geometry.js";
import type { Board, BoardPad, BoardPart, BoardSilk, Layout, Netlist, Point, SilkItem } from "./types.js";

/*
 * Netlist + layout → the board: every part's pads, courtyard and silkscreen in board coordinates,
 * with nets on the pads, then tracks, vias, zones, keepouts and the ratsnest. Parts without a
 * placement are laid out in a column right of the board, marked unplaced.
 */

/** Text on silk stays readable: 0° or 90°, never upside down. */
function readable(rotation: number): number {
  const a = normalizeAngle(rotation);
  if (a > 90 && a <= 270) return normalizeAngle(a - 180);
  return a;
}

export function compileBoard(netlist: Netlist, layout: Layout): Board {
  const outline = outlinePolygon(layout.board.outline);
  const bbox = boxOf(outline);
  const rules = layout.rules;
  const pads: BoardPad[] = [];
  const parts: BoardPart[] = [];
  const silk: BoardSilk[] = [];
  let parkY = bbox.maxY;
  const parkX = bbox.maxX + 6;

  for (const np of netlist.parts) {
    const fp = findFootprint(np.footprint);
    if (!fp) continue;
    const placement = layout.placements[np.ref];
    const placed = !!placement;
    const side = placement?.side ?? "top";
    const rotation = normalizeAngle(placement?.rotation ?? 0);
    let x: number;
    let y: number;
    if (placement) {
      x = placement.x;
      y = placement.y;
    } else {
      // Parked beside the board, one under another.
      const h = fp.courtyard.maxY - fp.courtyard.minY;
      x = parkX - fp.courtyard.minX;
      y = parkY - fp.courtyard.maxY;
      parkY -= h + 1.5;
    }
    const tf = partTransform(x, y, rotation, side);
    const netOf = new Map(np.pins.map((p) => [p.number, p] as const));
    const padIdx: number[] = [];
    for (const pd of fp.pads) {
      const [px, py] = tf([pd.x, pd.y]);
      const pin = netOf.get(pd.number);
      const tht = pd.drill !== undefined;
      padIdx.push(pads.length);
      pads.push({
        ref: np.ref,
        number: pd.number,
        name: pin?.name,
        net: pin?.net ?? null,
        x: px,
        y: py,
        width: pd.width,
        height: pd.height,
        rotation,
        shape: pd.shape,
        cornerRadius: pd.shape === "roundrect" ? Math.min(0.25, (pd.cornerRatio ?? 0.25) * Math.min(pd.width, pd.height)) : 0,
        drill: pd.drill,
        plated: tht ? pd.plated !== false : false,
        layers: pd.npth ? [] : tht ? ["top", "bottom"] : [side],
        side,
      });
    }
    const c = fp.courtyard;
    const courtyard = rectPolygon(c.minX, c.minY, c.maxX, c.maxY).map(tf);
    const b = fp.body;
    const body = rectPolygon(b.minX, b.minY, b.maxX, b.maxY).map(tf);
    for (const item of fp.silk) silk.push({ layer: side, ref: np.ref, item: transformSilk(item, tf, rotation, side) });
    const refAt = tf(fp.refAt);
    const size = Math.min(1, Math.max(0.6, (c.maxX - c.minX) * 0.45));
    silk.push({ layer: side, ref: np.ref, item: { kind: "text", text: np.ref, at: refAt, size, width: rules.silkWidth, rotation: readable(rotation), ref: true } });
    parts.push({
      ref: np.ref,
      value: np.value,
      footprint: np.footprint,
      mpn: np.mpn,
      placed,
      x,
      y,
      rotation,
      side,
      locked: !!placement?.locked,
      courtyard,
      body,
      pads: padIdx,
      bbox: boxOf(courtyard),
      throughHole: fp.throughHole,
    });
  }

  const board: Board = {
    outline,
    bbox,
    width: bbox.maxX - bbox.minX,
    height: bbox.maxY - bbox.minY,
    thickness: layout.board.thickness,
    layers: 2,
    rules,
    parts,
    pads,
    tracks: layout.tracks.map((t, index) => ({
      net: t.net,
      layer: t.layer,
      width: t.width ?? rules.netWidths[t.net] ?? rules.trackWidth,
      points: t.points,
      locked: !!t.locked,
      index,
    })),
    vias: layout.vias.map((v, index) => ({
      net: v.net,
      x: v.x,
      y: v.y,
      diameter: v.diameter ?? rules.viaDiameter,
      drill: v.drill ?? rules.viaDrill,
      locked: !!v.locked,
      index,
    })),
    zones: layout.zones.map((z) => ({ net: z.net, layer: z.layer, outline: z.outline === "board" ? outline : z.outline })),
    keepouts: layout.keepouts.map((k) => ({
      layer: k.layer ?? "both",
      polygon: k.rect ? rectPolygon(k.rect.x, k.rect.y, k.rect.x + k.rect.width, k.rect.y + k.rect.height) : (k.polygon ?? []),
      vias: k.vias !== false,
    })),
    silk,
    ratsnest: [],
  };
  board.ratsnest = connectivity(board).ratsnest;
  return board;
}

function transformSilk(item: SilkItem, tf: (p: Point) => Point, rotation: number, side: "top" | "bottom"): SilkItem {
  if (item.kind === "line") return { ...item, points: item.points.map(tf) };
  if (item.kind === "circle") return { ...item, center: tf(item.center) };
  return { ...item, at: tf(item.at), rotation: readable(item.rotation + (side === "bottom" ? -rotation : rotation)) };
}
