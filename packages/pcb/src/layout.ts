import type { BuildError, Keepout, Layout, LayoutTrack, LayoutVia, LayoutZone, Placement, Point, Rules } from "./types.js";

/*
 * layout.json: the board, its rules, where each part sits, tracks, vias, zones and keepouts.
 * Read forgivingly (missing pieces take defaults), written back with the keys it had plus ours,
 * numbers rounded to a micrometer so diffs stay small.
 */

export const DEFAULT_RULES: Rules = {
  clearance: 0.2,
  trackWidth: 0.25,
  minTrackWidth: 0.15,
  viaDiameter: 0.6,
  viaDrill: 0.3,
  minHole: 0.3,
  edgeClearance: 0.3,
  maskMargin: 0.05,
  silkWidth: 0.15,
  netWidths: {},
};

export class LayoutError extends Error {
  line?: number;
  column?: number;
  constructor(message: string, line?: number, column?: number) {
    super(message);
    this.name = "LayoutError";
    this.line = line;
    this.column = column;
  }
}

const isObject = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object" && !Array.isArray(v);
const num = (v: unknown): number | undefined => (typeof v === "number" && Number.isFinite(v) ? v : undefined);

function lineColumn(text: string, position: number): { line: number; column: number } {
  const before = text.slice(0, position);
  const line = before.split("\n").length;
  const column = position - before.lastIndexOf("\n");
  return { line, column };
}

function point(v: unknown, where: string): Point {
  if (!Array.isArray(v) || v.length < 2 || num(v[0]) === undefined || num(v[1]) === undefined) {
    throw new LayoutError(`${where}: expected a point [x, y] in millimeters, got ${JSON.stringify(v)}`);
  }
  return [v[0] as number, v[1] as number];
}

export function emptyLayout(): Layout {
  return {
    board: { outline: { width: 50, height: 30, cornerRadius: 1 }, layers: 2, thickness: 1.6 },
    rules: { ...DEFAULT_RULES, netWidths: {} },
    placements: {},
    tracks: [],
    vias: [],
    zones: [],
    keepouts: [],
  };
}

/** Parses layout.json. Throws a LayoutError (with the line when JSON itself is broken). */
export function parseLayout(text: string | undefined | null): Layout {
  if (text === undefined || text === null || !text.trim()) return emptyLayout();
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch (e) {
    const message = (e as Error).message;
    const pos = /position (\d+)/.exec(message);
    const lc = /line (\d+) column (\d+)/.exec(message);
    if (lc) throw new LayoutError(`layout.json isn't valid JSON: ${message.replace(/\s*\(line.*$/, "")}`, Number(lc[1]), Number(lc[2]));
    if (pos) {
      const { line, column } = lineColumn(text, Number(pos[1]));
      throw new LayoutError(`layout.json isn't valid JSON: ${message}`, line, column);
    }
    throw new LayoutError(`layout.json isn't valid JSON: ${message}`);
  }
  if (!isObject(raw)) throw new LayoutError("layout.json must be a JSON object with board, rules and placements");
  const out = emptyLayout();
  for (const [k, v] of Object.entries(raw)) {
    if (!["board", "rules", "placements", "tracks", "vias", "zones", "keepouts"].includes(k)) out[k] = v;
  }

  if (raw.board !== undefined) {
    if (!isObject(raw.board)) throw new LayoutError("layout.json: board must be an object");
    const b = raw.board;
    if (b.outline !== undefined) {
      if (Array.isArray(b.outline)) {
        const pts = b.outline.map((p, i) => point(p, `board.outline[${i}]`));
        if (pts.length < 3) throw new LayoutError("board.outline: a polygon needs at least 3 points");
        out.board.outline = pts;
      } else if (isObject(b.outline)) {
        const width = num(b.outline.width);
        const height = num(b.outline.height);
        if (!width || !height || width <= 0 || height <= 0) throw new LayoutError("board.outline: width and height must be positive numbers (mm)");
        out.board.outline = { width, height, cornerRadius: Math.max(0, num(b.outline.cornerRadius) ?? 0) };
      } else throw new LayoutError("board.outline: give { width, height, cornerRadius? } or a polygon [[x, y], …]");
    }
    const layers = num(b.layers);
    if (layers !== undefined && layers !== 2) throw new LayoutError(`board.layers: only 2-layer boards for now (got ${layers})`);
    const thickness = num(b.thickness);
    if (thickness !== undefined) out.board.thickness = thickness;
    for (const [k, v] of Object.entries(b)) if (!["outline", "layers", "thickness"].includes(k)) (out.board as Record<string, unknown>)[k] = v;
  }

  if (raw.rules !== undefined) {
    if (!isObject(raw.rules)) throw new LayoutError("layout.json: rules must be an object");
    for (const [k, v] of Object.entries(raw.rules)) {
      if (k === "netWidths") {
        if (!isObject(v)) throw new LayoutError("rules.netWidths: an object of net names to track widths");
        for (const [net, w] of Object.entries(v)) {
          const width = num(w);
          if (!width || width <= 0) throw new LayoutError(`rules.netWidths.${net}: a positive width in mm`);
          out.rules.netWidths[net] = width;
        }
        continue;
      }
      if (!(k in DEFAULT_RULES)) throw new LayoutError(`rules: unknown rule "${k}". Rules: ${Object.keys(DEFAULT_RULES).join(", ")}`);
      const n = num(v);
      if (n === undefined || n < 0) throw new LayoutError(`rules.${k}: a number of millimeters`);
      (out.rules as unknown as Record<string, number>)[k] = n;
    }
  }

  if (raw.placements !== undefined) {
    if (!isObject(raw.placements)) throw new LayoutError("layout.json: placements must be an object of references, such as { \"R1\": { \"x\": 10, \"y\": 8 } }");
    for (const [ref, p] of Object.entries(raw.placements)) {
      if (!isObject(p)) throw new LayoutError(`placements.${ref}: { x, y, rotation?, side? }`);
      const x = num(p.x);
      const y = num(p.y);
      if (x === undefined || y === undefined) throw new LayoutError(`placements.${ref}: x and y must be numbers (mm)`);
      const rotation = num(p.rotation) ?? 0;
      if (p.side !== undefined && p.side !== "top" && p.side !== "bottom") throw new LayoutError(`placements.${ref}.side: "top" or "bottom"`);
      const placement: Placement = { ...p, x, y, rotation } as Placement;
      if (p.side === "bottom") placement.side = "bottom";
      else placement.side = "top";
      out.placements[ref] = placement;
    }
  }

  const list = (key: string): unknown[] => {
    const v = raw[key];
    if (v === undefined) return [];
    if (!Array.isArray(v)) throw new LayoutError(`layout.json: ${key} must be a list`);
    return v;
  };

  out.tracks = list("tracks").map((t, i): LayoutTrack => {
    if (!isObject(t)) throw new LayoutError(`tracks[${i}]: { net, layer, width?, points }`);
    if (typeof t.net !== "string") throw new LayoutError(`tracks[${i}].net: the net's name`);
    if (t.layer !== "top" && t.layer !== "bottom") throw new LayoutError(`tracks[${i}].layer: "top" or "bottom"`);
    if (!Array.isArray(t.points) || t.points.length < 2) throw new LayoutError(`tracks[${i}].points: two or more [x, y] points`);
    const track: LayoutTrack = { ...t, net: t.net, layer: t.layer, points: t.points.map((p, j) => point(p, `tracks[${i}].points[${j}]`)) };
    const w = num(t.width);
    if (w !== undefined) track.width = w;
    return track;
  });

  out.vias = list("vias").map((v, i): LayoutVia => {
    if (!isObject(v) || typeof v.net !== "string" || num(v.x) === undefined || num(v.y) === undefined) throw new LayoutError(`vias[${i}]: { net, x, y, diameter?, drill? }`);
    return { ...v, net: v.net, x: v.x as number, y: v.y as number } as LayoutVia;
  });

  out.zones = list("zones").map((z, i): LayoutZone => {
    if (!isObject(z) || typeof z.net !== "string") throw new LayoutError(`zones[${i}]: { net, layer, outline: "board" | [[x, y], …] }`);
    if (z.layer !== "top" && z.layer !== "bottom") throw new LayoutError(`zones[${i}].layer: "top" or "bottom"`);
    const outline = z.outline === undefined || z.outline === "board" ? "board" : Array.isArray(z.outline) ? z.outline.map((p, j) => point(p, `zones[${i}].outline[${j}]`)) : null;
    if (!outline) throw new LayoutError(`zones[${i}].outline: "board" or a polygon`);
    return { ...z, net: z.net, layer: z.layer, outline };
  });

  out.keepouts = list("keepouts").map((k, i): Keepout => {
    if (!isObject(k)) throw new LayoutError(`keepouts[${i}]: { layer?, rect: { x, y, width, height } } or { polygon: [[x, y], …] }`);
    const layer = k.layer === undefined ? "both" : k.layer;
    if (layer !== "top" && layer !== "bottom" && layer !== "both") throw new LayoutError(`keepouts[${i}].layer: "top", "bottom" or "both"`);
    if (isObject(k.rect)) {
      const { x, y, width, height } = k.rect;
      if ([x, y, width, height].some((v) => num(v) === undefined)) throw new LayoutError(`keepouts[${i}].rect: { x, y, width, height }`);
      return { ...k, layer, rect: { x: x as number, y: y as number, width: width as number, height: height as number } } as Keepout;
    }
    if (Array.isArray(k.polygon)) return { ...k, layer, polygon: k.polygon.map((p, j) => point(p, `keepouts[${i}].polygon[${j}]`)) } as Keepout;
    throw new LayoutError(`keepouts[${i}]: give a rect or a polygon`);
  });

  return out;
}

const r = (v: number) => Math.round(v * 1000) / 1000;

function roundDeep(value: unknown): unknown {
  if (typeof value === "number") return r(value);
  if (Array.isArray(value)) return value.map(roundDeep);
  if (isObject(value)) return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, roundDeep(v)]));
  return value;
}

/**
 * layout.json's text. Points sit on one line each, so a board's routes stay readable and diffs
 * small; everything else is indented JSON.
 */
export function serializeLayout(layout: Layout): string {
  const clean = roundDeep(layout) as Layout;
  const placements: Record<string, Placement> = {};
  for (const ref of Object.keys(clean.placements).sort(naturalCompare)) {
    const p = clean.placements[ref]!;
    const out: Placement = { ...p };
    if (!out.rotation) delete out.rotation;
    if (out.side === "top") delete out.side;
    placements[ref] = out;
  }
  const rules: Record<string, unknown> = { ...clean.rules };
  if (!Object.keys(clean.rules.netWidths ?? {}).length) delete rules.netWidths;
  const doc: Record<string, unknown> = { ...clean, rules, placements };
  if (!clean.keepouts.length) delete doc.keepouts;
  const text = JSON.stringify(doc, null, 2);
  // Fold arrays of numbers (points) and short objects in tracks/vias/placements onto one line.
  return (
    text
      .replace(/\[\s*(-?[\d.e+-]+),\s*(-?[\d.e+-]+)\s*\]/g, "[$1, $2]")
      .replace(/\{\n\s*("(?:x|net)"[^{}[\]]*?)\n\s*\}/g, (_m, body: string) => `{ ${body.replace(/,\n\s*/g, ", ")} }`)
      .replace(/("points": )\[\n\s*((?:\[[^\]]*\],?\s*)+)\n\s*\]/g, (_m, key: string, body: string) => `${key}[${body.replace(/,\s*\n\s*/g, ", ").trim()}]`) + "\n"
  );
}

export function naturalCompare(a: string, b: string): number {
  return a.localeCompare(b, "en", { numeric: true });
}

export function layoutErrorToBuildError(e: unknown): BuildError {
  if (e instanceof LayoutError) return { file: "layout.json", message: e.message, line: e.line, column: e.column };
  return { file: "layout.json", message: (e as Error)?.message ?? String(e) };
}
