import { copperItems, netGroups, type CopperItem } from "../connectivity.js";
import { dist, makeShape, padShape, pointSegmentDistance, type Shape } from "../geometry.js";
import type { Board, CopperLayer, Layout, LayoutTrack, LayoutVia, Point, RouteResult } from "../types.js";
import {
  BLOCK,
  FREE,
  MULTI,
  choosePitch,
  distToShape,
  forNodesNear,
  makeGrid,
  markHard,
  markSoft,
  nearestNode,
  nodePoint,
  outlineField,
  polygonNodes,
  rangeOf,
  type Grid,
  type NodeRange,
} from "./grid.js";
import { Searcher, type ClassRasters, type Costs, type Endpoint } from "./search.js";
import { simplifyRun } from "./simplify.js";
import { BOTTOM, MARGIN, Space, TOP, type Cu } from "./space.js";

/*
 * The autorouter (README.md beside this file has the whole story). Per net, the copper that already
 * touches (pads, tracks, vias) forms islands; the connections to make are a minimum spanning tree
 * over each net's islands, like the ratsnest. Shortest connections go first. Each one is an A*
 * search on the grid from every node where a track could leave the islands joined so far to the
 * nearest island still apart (so later connections can tee into earlier tracks); pads are entered
 * from inside or along octilinear escape rays from their centers. When a connection finds no clear
 * path nearby, a second search may cross other nets' router copper at a cost; the nets it crosses
 * are ripped up and queued again, and the places fought over get dearer for every later search
 * (rip-up and reroute with a history cost, capped per net, per connection and overall). Paths are
 * cleaned into octilinear polylines, checked exactly against the rules, and appended to
 * layout.json's tracks and vias.
 */

export interface RouteOptions {
  /** Route only these nets (the rest stay as they are, and in the way). */
  nets?: string[];
  /** Stop after this long (default 15s); connections not made by then are reported failed. */
  timeoutMs?: number;
  /** Called as connections are made: done of total. */
  onProgress?: (done: number, total: number) => void;
}

export const DEFAULT_TIMEOUT_MS = 15_000;

/** A track width class (or the via): the rasters, the half-width and how far copper reaches. */
interface WidthClass extends ClassRasters {
  half: number;
  /** Nodes closer than this to another net's copper are taken. */
  reach: number;
  via: boolean;
}

interface Terminal extends Endpoint {
  /**
   * Points from the node to where the track should end (a pad's or a via's center), when that's
   * not the node itself: the center, or for an escape a point on a ray from the center, then the
   * center.
   */
  attach: Point[] | null;
  /** An escape: the node lies outside the copper, so the track must keep its attach legs. */
  escape?: boolean;
}

interface Island {
  /** Board pad indices. */
  pads: number[];
  /** Indices into NetState.base. */
  items: number[];
  terms: Terminal[] | null;
}

interface RouteRec {
  id: number;
  net: NetState;
  tracks: LayoutTrack[];
  vias: LayoutVia[];
  cus: Cu[];
  items: CopperItem[];
  terms: Terminal[];
  alive: boolean;
  group: number;
}

interface Conn {
  id: number;
  net: NetState;
  a: number;
  b: number;
  fromPad: number;
  toPad: number;
  length: number;
  status: "pending" | "routed" | "failed";
  ripsCaused: number;
  /** The net's version when this connection proved impossible (fixed copper in the way). */
  impossibleAt: number;
}

interface NetState {
  idx: number;
  name: string;
  cls: WidthClass;
  width: number;
  base: CopperItem[];
  islands: Island[];
  groupOf: number[];
  routes: RouteRec[];
  conns: Conn[];
  rips: number;
  /** Bumped whenever the net's groups change. */
  version: number;
}

/** Each net may be ripped up this many times; each connection may rip others this many times. */
const MAX_NET_RIPS = 6;
const MAX_CONN_RIPS = 4;
/** What one rip-up adds to the cost of each contested state (mm of track). */
const HISTORY_STEP = 0.1;
/** The most a via next to a surface-mount pad costs on top of any via (mm of track). */
const VIA_CROWD_COST = 1.5;
/** How many passes over the connections that failed. */
const PASSES = 3;

/**
 * A minimum spanning tree (Prim's) over sets of pads, each pair of sets joined between their
 * nearest pads: the connections a net still needs.
 */
function spanningTree(sets: number[][], board: Board): { a: number; b: number; pa: number; pb: number; d: number }[] {
  const k = sets.length;
  const out: { a: number; b: number; pa: number; pb: number; d: number }[] = [];
  const inTree = new Uint8Array(k);
  if (!k) return out;
  inTree[0] = 1;
  for (let added = 1; added < k; added++) {
    let best: { a: number; b: number; pa: number; pb: number; d: number } | null = null;
    for (let a = 0; a < k; a++) {
      if (!inTree[a]) continue;
      for (let b = 0; b < k; b++) {
        if (inTree[b]) continue;
        for (const pa of sets[a]!) {
          for (const pb of sets[b]!) {
            const A = board.pads[pa]!;
            const B = board.pads[pb]!;
            const d = Math.hypot(A.x - B.x, A.y - B.y);
            if (!best || d < best.d - 1e-9) best = { a, b, pa, pb, d };
          }
        }
      }
    }
    if (!best) break;
    inTree[best.b] = 1;
    out.push(best);
  }
  return out;
}

const layerBit = (l: CopperLayer) => (l === "top" ? TOP : BOTTOM);
const LAYER_NAMES: CopperLayer[] = ["top", "bottom"];

export class Router {
  readonly grid: Grid;
  readonly space: Space;
  readonly classes: WidthClass[] = [];
  readonly viaClass: WidthClass;
  readonly nets: NetState[] = [];
  private readonly netByIdx = new Map<number, NetState>();
  readonly conns: Conn[] = [];
  private readonly routes: RouteRec[] = [];
  private readonly searcher: Searcher;
  private readonly costs: Costs;
  private readonly viaRadius: number;
  /** Per node: the extra cost of a via there (close to surface-mount pads). */
  private readonly viaExtra: Float32Array;
  /** Per state: the extra cost of places connections fought over (grows with each rip-up there). */
  private readonly history: Float32Array;
  private readonly penaltyBase: number;
  private nextItemIndex: number;
  private ripBudget: number;
  timedOut = false;

  constructor(
    readonly board: Board,
    options: RouteOptions,
    private readonly deadline: number,
  ) {
    const rules = board.rules;
    const placed = new Set(board.parts.filter((p) => p.placed).map((p) => p.ref));
    const netIndex = new Map<string, number>();
    const idxOf = (name: string) => {
      let i = netIndex.get(name);
      if (i === undefined) netIndex.set(name, (i = netIndex.size));
      return i;
    };
    for (const pad of board.pads) if (pad.net && placed.has(pad.ref)) idxOf(pad.net);
    for (const t of board.tracks) idxOf(t.net);
    for (const v of board.vias) idxOf(v.net);
    // Rasters hold net indices in 16 bits.
    if (netIndex.size > 32_000) throw new Error(`The router handles up to 32,000 nets; this board has ${netIndex.size}`);

    // The nets to route: those whose copper is in more than one island.
    const items = copperItems(board);
    const only = options.nets ? new Set(options.nets) : null;
    const byNet = new Map<string, CopperItem[]>();
    for (const it of items) {
      if (only && !only.has(it.net)) continue;
      let l = byNet.get(it.net);
      if (!l) byNet.set(it.net, (l = []));
      l.push(it);
    }
    const widthOf = (name: string) => rules.netWidths[name] ?? rules.trackWidth;
    const pending: { name: string; base: CopperItem[]; islands: Island[] }[] = [];
    for (const name of [...byNet.keys()].sort()) {
      const base = byNet.get(name)!;
      const groups = netGroups(base).get(name)?.groups ?? [];
      const islands: Island[] = groups
        .map((g) => ({ items: g.slice().sort((a, b) => a - b), pads: g.filter((i) => base[i]!.kind === "pad").map((i) => base[i]!.index).sort((a, b) => a - b), terms: null }))
        .filter((isl) => isl.pads.length > 0)
        .sort((a, b) => a.pads[0]! - b.pads[0]!);
      if (islands.length >= 2) pending.push({ name, base, islands });
    }

    const minWidth = pending.length ? Math.min(...pending.map((p) => widthOf(p.name))) : rules.trackWidth;
    // The closest two pads of one part are (fine-pitch parts get a finer grid).
    let minPadPitch = Infinity;
    for (const part of board.parts) {
      if (!part.placed) continue;
      const pads = part.pads.map((i) => board.pads[i]!).filter((p) => p.layers.length);
      for (let i = 0; i < pads.length; i++) {
        for (let j = i + 1; j < pads.length; j++) minPadPitch = Math.min(minPadPitch, Math.hypot(pads[i]!.x - pads[j]!.x, pads[i]!.y - pads[j]!.y));
      }
    }
    this.grid = makeGrid(board.bbox, choosePitch(board.bbox, rules.clearance, minWidth, minPadPitch));
    const g = this.grid.g;
    this.viaRadius = rules.viaDiameter / 2;
    this.space = new Space(
      board.bbox,
      board.outline,
      board.keepouts.map((k) => ({ layers: k.layer === "both" ? TOP | BOTTOM : layerBit(k.layer), polygon: k.polygon, vias: k.vias })),
      rules.clearance,
      rules.edgeClearance,
    );
    // A via costs as much as 5 via diameters of track (3mm at 0.6mm): fewer vias for a little length.
    this.costs = { bend45: 0.2, bend90: 0.6, via: Math.max(2, 5 * rules.viaDiameter) };
    this.penaltyBase = Math.max(4, Math.min(board.width, board.height) / 6);
    this.searcher = new Searcher(this.grid);
    this.nextItemIndex = board.tracks.length + board.vias.length + 1;

    const slack = (r: number) => Math.sqrt(r * r + (g * g) / 2);
    const rasters = (): ClassRasters => {
      const n = this.grid.n;
      const mk = () => new Int16Array(n).fill(FREE);
      return { hard: [mk(), mk()], soft: [mk(), mk()] };
    };
    const classByHalf = new Map<number, WidthClass>();
    for (const p of pending) {
      const half = widthOf(p.name) / 2;
      if (!classByHalf.has(half)) {
        const cls: WidthClass = { ...rasters(), half, reach: slack(rules.clearance + half + MARGIN), via: false };
        classByHalf.set(half, cls);
        this.classes.push(cls);
      }
    }
    this.viaClass = { ...rasters(), half: this.viaRadius, reach: rules.clearance + this.viaRadius + MARGIN, via: true };
    const all = [...this.classes, this.viaClass];

    // What never moves: pads, holes, existing tracks and vias.
    const addHard = (net: number, layers: number, shape: Shape, smd: boolean) => {
      this.space.add(net, layers, shape, false, smd);
      for (const cls of all) {
        const owner = cls.via && smd ? BLOCK : net;
        for (let l = 0; l < 2; l++) {
          if (!(layers & (l === 0 ? TOP : BOTTOM))) continue;
          const arr = cls.hard[l as 0 | 1];
          forNodesNear(this.grid, shape, cls.reach, (idx) => markHard(arr, idx, owner));
        }
      }
    };
    for (const pad of board.pads) {
      if (!placed.has(pad.ref)) continue;
      if (!pad.layers.length) {
        addHard(BLOCK, TOP | BOTTOM, makeShape([[pad.x, pad.y]], (pad.drill ?? pad.width) / 2), false);
        continue;
      }
      const layers = pad.layers.reduce((m, l) => m | layerBit(l), 0);
      // Vias stay off surface-mount pads, but may sit in large ones of their net (thermal pads).
      const thermal = Math.min(pad.width, pad.height) >= 3 * rules.viaDiameter;
      addHard(pad.net ? netIndex.get(pad.net)! : BLOCK, layers, padShape(pad), pad.drill === undefined && !thermal);
    }
    for (const t of board.tracks) {
      for (let i = 0; i + 1 < t.points.length; i++) addHard(netIndex.get(t.net)!, layerBit(t.layer), makeShape([t.points[i]!, t.points[i + 1]!], t.width / 2), false);
    }
    for (const v of board.vias) addHard(netIndex.get(v.net)!, TOP | BOTTOM, makeShape([[v.x, v.y]], v.diameter / 2), false);

    // Vias close to surface-mount pads cost more, so fan-out vias leave the space beside a row of
    // fine-pitch pads to the tracks that must escape between them.
    this.viaExtra = new Float32Array(this.grid.n);
    this.history = new Float32Array(this.grid.n * 2);
    const crowd = 1;
    for (const pad of board.pads) {
      if (!placed.has(pad.ref) || pad.drill !== undefined || !pad.layers.length) continue;
      const shape = padShape(pad);
      forNodesNear(this.grid, shape, crowd, (idx) => {
        const [x, y] = nodePoint(this.grid, idx);
        const extra = VIA_CROWD_COST * (1 - Math.max(0, distToShape(x, y, shape)) / crowd);
        if (extra > this.viaExtra[idx]!) this.viaExtra[idx] = extra;
      });
    }

    // The board's edge.
    const edgeReach = (cls: WidthClass) => (cls.via ? rules.edgeClearance + cls.half + MARGIN : slack(rules.edgeClearance + cls.half + MARGIN));
    const field = outlineField(this.grid, board.outline, Math.max(...all.map(edgeReach)) + g);
    for (const cls of all) {
      const er = edgeReach(cls);
      for (let idx = 0; idx < this.grid.n; idx++) {
        if (!field.inside[idx] || field.edge[idx]! < er) {
          cls.hard[0][idx] = BLOCK;
          cls.hard[1][idx] = BLOCK;
        }
      }
    }

    // Keepouts.
    for (const k of board.keepouts) {
      if (k.polygon.length < 3) continue;
      const kl = k.layer === "both" ? TOP | BOTTOM : layerBit(k.layer);
      const reachOf = (cls: WidthClass) => (cls.via ? cls.half + MARGIN : slack(cls.half + MARGIN));
      polygonNodes(this.grid, k.polygon, Math.max(...all.map(reachOf)) + g, (idx, inside, d) => {
        for (const cls of all) {
          if (!inside && d >= reachOf(cls)) continue;
          if (cls.via) {
            if (k.vias) {
              cls.hard[0][idx] = BLOCK;
              cls.hard[1][idx] = BLOCK;
            }
            continue;
          }
          if (kl & TOP) cls.hard[0][idx] = BLOCK;
          if (kl & BOTTOM) cls.hard[1][idx] = BLOCK;
        }
      });
    }

    // Nets and their connections: a minimum spanning tree over each net's islands (Prim's).
    for (const p of pending) {
      const idx = netIndex.get(p.name)!;
      const net: NetState = {
        idx,
        name: p.name,
        cls: classByHalf.get(widthOf(p.name) / 2)!,
        width: widthOf(p.name),
        base: p.base,
        islands: p.islands,
        groupOf: p.islands.map((_, i) => i),
        routes: [],
        conns: [],
        rips: 0,
        version: 0,
      };
      for (const e of spanningTree(p.islands.map((isl) => isl.pads), board)) {
        const conn: Conn = { id: this.conns.length, net, a: e.a, b: e.b, fromPad: e.pa, toPad: e.pb, length: e.d, status: "pending", ripsCaused: 0, impossibleAt: -1 };
        net.conns.push(conn);
        this.conns.push(conn);
      }
      this.nets.push(net);
      this.netByIdx.set(idx, net);
    }
    this.ripBudget = Math.max(40, this.conns.length * 6);
  }

  // -------------------------------------------------------------------------------------------
  // Islands, groups and terminals

  private connected(c: Conn): boolean {
    return c.net.groupOf[c.a] === c.net.groupOf[c.b];
  }

  /** Connections made so far: per net, islands less the groups still apart. */
  private made(): number {
    let missing = 0;
    for (const net of this.nets) missing += new Set(net.groupOf).size - 1;
    return this.conns.length - missing;
  }

  /** Recomputes which islands (and router tracks) of a net touch. */
  private regroup(net: NetState): void {
    const items = net.base.slice();
    const firstOf: number[] = [];
    for (const r of net.routes) {
      firstOf.push(items.length);
      items.push(...r.items);
    }
    const groups = netGroups(items).get(net.name)?.groups ?? [];
    const groupOfItem = new Int32Array(items.length).fill(-1);
    groups.forEach((g, gi) => {
      for (const i of g) groupOfItem[i] = gi;
    });
    net.groupOf = net.islands.map((isl) => groupOfItem[isl.items[0]!]!);
    net.version++;
    net.routes.forEach((r, i) => {
      r.group = r.items.length ? groupOfItem[firstOf[i]!]! : -1;
    });
  }

  private islandTerms(net: NetState, isl: Island): Terminal[] {
    if (isl.terms) return isl.terms;
    const { grid } = this;
    const n = grid.n;
    const half = net.cls.half;
    const terms: Terminal[] = [];
    for (const i of isl.items) {
      const it = net.base[i]!;
      if (it.kind === "pad") {
        const pad = this.board.pads[it.index]!;
        const center: Point = [pad.x, pad.y];
        for (const l of pad.layers) {
          const L = l === "top" ? 0 : 1;
          forNodesNear(grid, it.shape, half * 0.5, (idx) => {
            const p = nodePoint(grid, idx);
            const d = distToShape(p[0], p[1], it.shape);
            terms.push({ state: L * n + idx, cost: dist(p, center) + (d > 0 ? 0.3 : 0), attach: [center] });
          });
          this.escapes(net, center, Math.hypot(pad.width, pad.height) / 2, L, terms);
        }
      } else {
        const attach: Point[] | null = it.kind === "via" ? [it.anchors[0]!] : null;
        for (const l of it.layers) {
          const L = l === "top" ? 0 : 1;
          forNodesNear(grid, it.shape, half * 0.5, (idx) => {
            const p = nodePoint(grid, idx);
            terms.push({ state: L * n + idx, cost: 0.1 + Math.max(0, distToShape(p[0], p[1], it.shape)), attach });
          });
        }
      }
    }
    isl.terms = terms;
    return terms;
  }

  /**
   * Escapes from a pad's center: along each of the 8 octilinear rays, the first grid nodes beside
   * the ray that are clear, joined to the ray by a short 0° or 90° jog. They reach pads whose
   * centers fall between nodes where no node near the pad is clear (fine-pitch parts).
   */
  private escapes(net: NetState, center: Point, radius: number, L: number, out: Terminal[]): void {
    const { grid, space } = this;
    const { g, ox, oy } = grid;
    const half = net.cls.half;
    const bit = L === 0 ? TOP : BOTTOM;
    const hard = net.cls.hard[L as 0 | 1];
    const reach = radius + 1.5;
    const snap = (v: number) => Math.round(v * 1000) / 1000;
    for (let d = 0; d < 8; d++) {
      const dx = [1, 1, 0, -1, -1, -1, 0, 1][d]!;
      const dy = [0, 1, 1, 1, 0, -1, -1, -1][d]!;
      let found = 0;
      // Walk the ray across grid columns (or rows, for a vertical ray).
      const alongX = dx !== 0;
      const c0 = alongX ? center[0] : center[1];
      const o = alongX ? ox : oy;
      const sgn = alongX ? dx : dy;
      let k = sgn > 0 ? Math.floor((c0 - o) / g + 1e-9) + 1 : Math.ceil((c0 - o) / g - 1e-9) - 1;
      for (let guard = 0; guard < 200 && found < 2; guard++, k += sgn) {
        const line = snap(o + k * g);
        const u = Math.abs(line - c0);
        if (u * (dx && dy ? Math.SQRT2 : 1) > reach) break;
        const R: Point = alongX ? [line, snap(center[1] + dy * u)] : [snap(center[0] + dx * u), line];
        if (!space.segmentOk(net.idx, bit, center, R, half, true)) break;
        // The nodes on this column (row) beside the ray.
        const across = alongX ? R[1] : R[0];
        const oa = alongX ? oy : ox;
        const lo = Math.floor((across - oa) / g + 1e-9);
        for (const j of lo * g + oa === across ? [lo] : [lo, lo + 1]) {
          const ix = alongX ? k : j;
          const iy = alongX ? j : k;
          if (ix < 0 || iy < 0 || ix >= grid.nx || iy >= grid.ny) continue;
          const idx = iy * grid.nx + ix;
          const h = hard[idx]!;
          if (h !== FREE && h !== net.idx) continue;
          const N = nodePoint(grid, idx);
          if (dist(N, R) > 1e-9 && !space.segmentOk(net.idx, bit, R, N, half, true)) continue;
          const attach = dist(N, R) > 1e-9 ? [R, center] : [center];
          out.push({ state: L * grid.n + idx, cost: dist(center, R) + dist(R, N) + 0.05, attach, escape: true });
          found++;
        }
      }
    }
  }

  /** The escape's legs, against everything on the board now (router copper included). */
  private legsClear(net: NetState, t: Terminal): boolean {
    if (!t.escape || !t.attach) return true;
    const n = this.grid.n;
    const bit = t.state >= n ? BOTTOM : TOP;
    let prev = nodePoint(this.grid, t.state % n);
    for (const p of t.attach) {
      if (!this.space.segmentOk(net.idx, bit, prev, p, net.cls.half)) return false;
      prev = p;
    }
    return true;
  }

  private groupTerms(net: NetState, group: number): Terminal[] {
    const out: Terminal[] = [];
    net.islands.forEach((isl, i) => {
      if (net.groupOf[i] === group) out.push(...this.islandTerms(net, isl));
    });
    for (const r of net.routes) if (r.group === group) out.push(...r.terms);
    return out;
  }

  private hardLegal(net: NetState, state: number): boolean {
    const n = this.grid.n;
    const L = state >= n ? 1 : 0;
    const h = net.cls.hard[L][state - L * n]!;
    return h === FREE || h === net.idx;
  }

  private legal(net: NetState, state: number): boolean {
    const n = this.grid.n;
    const L = state >= n ? 1 : 0;
    const idx = state - L * n;
    const h = net.cls.hard[L][idx]!;
    if (h !== FREE && h !== net.idx) return false;
    const s = net.cls.soft[L][idx]!;
    return s === FREE || s === net.idx;
  }

  // -------------------------------------------------------------------------------------------
  // Router copper: add, rip up

  private rasterSoft(cu: Cu, clip?: NodeRange): void {
    for (const cls of [...this.classes, this.viaClass]) {
      for (let l = 0; l < 2; l++) {
        if (!(cu.layers & (l === 0 ? TOP : BOTTOM))) continue;
        const arr = cls.soft[l as 0 | 1];
        forNodesNear(this.grid, cu.shape, cls.reach, (idx) => markSoft(arr, idx, cu.net), clip);
      }
    }
  }

  private maxReach(): number {
    return Math.max(this.viaClass.reach, ...this.classes.map((c) => c.reach));
  }

  private ripNet(net: NetState): void {
    if (!net.routes.length) return;
    let minX = Infinity;
    let minY = Infinity;
    let maxX = -Infinity;
    let maxY = -Infinity;
    for (const r of net.routes) {
      r.alive = false;
      for (const cu of r.cus) {
        this.space.remove(cu);
        minX = Math.min(minX, cu.shape.box.minX);
        minY = Math.min(minY, cu.shape.box.minY);
        maxX = Math.max(maxX, cu.shape.box.maxX);
        maxY = Math.max(maxY, cu.shape.box.maxY);
      }
    }
    net.routes = [];
    net.rips++;
    this.ripBudget--;
    // Redraw the soft rasters where the ripped copper reached.
    const reach = this.maxReach() + this.grid.g;
    const range = rangeOf(this.grid, minX - reach, minY - reach, maxX + reach, maxY + reach);
    if (range) {
      for (const cls of [...this.classes, this.viaClass]) {
        for (const arr of cls.soft) {
          for (let iy = range.y0; iy <= range.y1; iy++) arr.fill(FREE, iy * this.grid.nx + range.x0, iy * this.grid.nx + range.x1 + 1);
        }
      }
      const box = { minX: minX - reach, minY: minY - reach, maxX: maxX + reach, maxY: maxY + reach };
      this.space.query(box, (cu) => {
        if (cu.soft) this.rasterSoft(cu, range);
      });
    }
    this.regroup(net);
  }

  /**
   * Makes the contested part of a path dearer for every later search: the states where it crossed
   * other nets' router copper, and their neighbors.
   */
  private remember(net: NetState, states: number[]): void {
    const { grid } = this;
    const { n, nx, ny } = grid;
    for (const s of states) {
      const L = s >= n ? 1 : 0;
      const idx = s - L * n;
      const sv = net.cls.soft[L as 0 | 1][idx]!;
      if (sv === FREE || sv === net.idx) continue;
      const ix = idx % nx;
      const iy = (idx / nx) | 0;
      const r = 2;
      for (let y = Math.max(0, iy - r); y <= Math.min(ny - 1, iy + r); y++) {
        for (let x = Math.max(0, ix - r); x <= Math.min(nx - 1, ix + r); x++) this.history[L * n + y * nx + x] += HISTORY_STEP;
      }
    }
  }

  /** Nets whose router copper is in the way of these path states. */
  private victims(net: NetState, states: number[]): Set<number> {
    const { grid } = this;
    const n = grid.n;
    const out = new Set<number>();
    const look = (L: number, idx: number, cls: WidthClass) => {
      const sv = cls.soft[L as 0 | 1][idx]!;
      if (sv === FREE || sv === net.idx) return;
      const [x, y] = nodePoint(grid, idx);
      const r = cls.reach;
      this.space.query({ minX: x - r, minY: y - r, maxX: x + r, maxY: y + r }, (cu) => {
        if (!cu.soft || cu.net === net.idx || !(cu.layers & (L === 0 ? TOP : BOTTOM))) return;
        if (distToShape(x, y, cu.shape) < r) out.add(cu.net);
      });
    };
    for (let i = 0; i < states.length; i++) {
      const s = states[i]!;
      const L = s >= n ? 1 : 0;
      const idx = s - L * n;
      look(L, idx, net.cls);
      if (i > 0 && states[i - 1]! % n === idx && states[i - 1] !== s) {
        look(0, idx, this.viaClass);
        look(1, idx, this.viaClass);
        look(1 - L, idx, net.cls);
      }
    }
    return out;
  }

  // -------------------------------------------------------------------------------------------
  // One connection

  private window(sources: Terminal[], targets: Terminal[]): { local: NodeRange; sources: Terminal[] } {
    const { grid } = this;
    const { n, nx } = grid;
    let x0 = Infinity;
    let y0 = Infinity;
    let x1 = -Infinity;
    let y1 = -Infinity;
    for (const t of targets) {
      const idx = t.state % n;
      x0 = Math.min(x0, idx % nx);
      x1 = Math.max(x1, idx % nx);
      y0 = Math.min(y0, (idx / nx) | 0);
      y1 = Math.max(y1, (idx / nx) | 0);
    }
    const gap = (t: Terminal) => {
      const idx = t.state % n;
      const ix = idx % nx;
      const iy = (idx / nx) | 0;
      return Math.max(ix < x0 ? x0 - ix : ix > x1 ? ix - x1 : 0, iy < y0 ? y0 - iy : iy > y1 ? iy - y1 : 0);
    };
    let dmin = Infinity;
    for (const s of sources) dmin = Math.min(dmin, gap(s));
    const margin = Math.round(3 / grid.g);
    const near = sources.filter((s) => gap(s) <= dmin * 1.5 + margin);
    for (const s of near) {
      const idx = s.state % n;
      x0 = Math.min(x0, idx % nx);
      x1 = Math.max(x1, idx % nx);
      y0 = Math.min(y0, (idx / nx) | 0);
      y1 = Math.max(y1, (idx / nx) | 0);
    }
    const grow = Math.max(margin, Math.round(0.25 * Math.max(x1 - x0, y1 - y0)));
    return {
      local: { x0: Math.max(0, x0 - grow), y0: Math.max(0, y0 - grow), x1: Math.min(grid.nx - 1, x1 + grow), y1: Math.min(grid.ny - 1, y1 + grow) },
      sources: near,
    };
  }

  /** Nets of router copper in the way of a terminal: on its node, or across its escape legs. */
  private termConflicts(net: NetState, t: Terminal): Set<number> {
    const out = new Set<number>();
    const n = this.grid.n;
    const L = t.state >= n ? 1 : 0;
    const idx = t.state - L * n;
    if (net.cls.soft[L as 0 | 1][idx] !== FREE && net.cls.soft[L as 0 | 1][idx] !== net.idx) {
      const [x, y] = nodePoint(this.grid, idx);
      const r = net.cls.reach;
      this.space.query({ minX: x - r, minY: y - r, maxX: x + r, maxY: y + r }, (cu) => {
        if (cu.soft && cu.net !== net.idx && cu.layers & (L === 0 ? TOP : BOTTOM) && distToShape(x, y, cu.shape) < r) out.add(cu.net);
      });
    }
    if (t.escape && t.attach) {
      let prev = nodePoint(this.grid, idx);
      for (const p of t.attach) {
        this.space.softConflicts(net.idx, L === 0 ? TOP : BOTTOM, prev, p, net.cls.half, out);
        prev = p;
      }
    }
    return out;
  }

  /** Whether fixed copper leaves any way between the connection's two sides. */
  private possible(c: Conn): boolean | "timeout" {
    const net = c.net;
    if (c.impossibleAt === net.version) return false;
    const terms = (g: number) => this.groupTerms(net, g).filter((t) => this.hardLegal(net, t.state));
    let src = terms(net.groupOf[c.a]!);
    let dst = terms(net.groupOf[c.b]!);
    if (src.length < dst.length) [src, dst] = [dst, src];
    const res = src.length && dst.length ? this.searcher.reachable({ net: net.idx, track: net.cls, via: this.viaClass, sources: src, targets: dst, deadline: this.deadline }) : false;
    if (res === false) c.impossibleAt = net.version;
    return res;
  }

  private tryRoute(c: Conn, ripMode: boolean, scopes: ("local" | "full")[]): boolean | "timeout" {
    const net = c.net;
    const ga = net.groupOf[c.a]!;
    const gb = net.groupOf[c.b]!;
    const penalty = ripMode
      ? (owner: number) => {
          if (owner === MULTI) return this.penaltyBase * 3;
          const o = this.netByIdx.get(owner);
          if (!o || o.rips >= MAX_NET_RIPS) return Infinity;
          return this.penaltyBase * (1 + o.rips);
        }
      : null;
    // Terminals: clear ones; in rip-up mode also those only router copper is in the way of, at
    // that copper's penalty.
    const usable = (list: Terminal[]): Terminal[] => {
      const out: Terminal[] = [];
      for (const t of list) {
        if (!this.hardLegal(net, t.state)) continue;
        if (this.legal(net, t.state) && this.legsClear(net, t)) {
          out.push(t);
          continue;
        }
        if (!penalty) continue;
        let extra = 0;
        for (const owner of this.termConflicts(net, t)) extra += penalty(owner);
        if (extra < Infinity) out.push({ ...t, cost: t.cost + extra });
      }
      return out;
    };
    let src = usable(this.groupTerms(net, ga));
    let dst = usable(this.groupTerms(net, gb));
    if (!src.length || !dst.length) return false;
    // The bigger group seeds the search; the smaller one is the goal the heuristic aims at.
    if (src.length < dst.length) [src, dst] = [dst, src];
    const full: NodeRange = { x0: 0, y0: 0, x1: this.grid.nx - 1, y1: this.grid.ny - 1 };
    const { local, sources: near } = this.window(src, dst);
    const narrower = local.x0 > 0 || local.y0 > 0 || local.x1 < full.x1 || local.y1 < full.y1 || near.length < src.length;
    const attempts: { window: NodeRange; sources: Terminal[] }[] = [];
    if (scopes.includes("local")) attempts.push({ window: local, sources: near });
    if (scopes.includes("full") && (narrower || !scopes.includes("local"))) attempts.push({ window: full, sources: src });
    for (const at of attempts) {
      const res = this.searcher.run({
        net: net.idx,
        track: net.cls,
        via: this.viaClass,
        sources: at.sources,
        targets: dst,
        window: at.window,
        penalty,
        viaExtra: this.viaExtra,
        history: this.history,
        costs: this.costs,
        deadline: this.deadline,
      });
      if (res.kind === "timeout") return "timeout";
      if (res.kind === "none") continue;
      if (ripMode) {
        const victims = this.victims(net, res.states);
        const first = this.termAt(src, res.states[0]!);
        const last = this.termAt(dst, res.states[res.states.length - 1]!);
        for (const t of [first, last]) if (t) for (const v of this.termConflicts(net, t)) victims.add(v);
        for (const v of victims) {
          const o = this.netByIdx.get(v);
          if (!o || o.rips >= MAX_NET_RIPS) return false;
        }
        if (victims.size) {
          c.ripsCaused++;
          this.remember(net, res.states);
        }
        for (const v of [...victims].sort((a, b) => a - b)) this.ripNet(this.netByIdx.get(v)!);
      }
      return this.commit(net, res.states, src, dst);
    }
    return false;
  }

  private termAt(list: Terminal[], state: number): Terminal | null {
    let best: Terminal | null = null;
    for (const t of list) if (t.state === state && (!best || t.cost < best.cost)) best = t;
    return best;
  }

  /** Turns a path into tracks and vias, checks them exactly, and adds them. */
  private commit(net: NetState, states: number[], src: Terminal[], dst: Terminal[]): boolean {
    const { grid, space } = this;
    const n = grid.n;
    const first = this.termAt(src, states[0]!);
    const last = this.termAt(dst, states[states.length - 1]!);
    const half = net.cls.half;

    const runs: { L: number; nodes: number[] }[] = [];
    const viaNodes: number[] = [];
    for (const s of states) {
      const L = s >= n ? 1 : 0;
      const idx = s - L * n;
      const cur = runs[runs.length - 1];
      if (cur && cur.L === L) cur.nodes.push(idx);
      else {
        if (cur) viaNodes.push(idx);
        runs.push({ L, nodes: [idx] });
      }
    }

    const tracks: LayoutTrack[] = [];
    for (let r = 0; r < runs.length; r++) {
      const run = runs[r]!;
      const layer = LAYER_NAMES[run.L]!;
      const bit = layerBit(layer);
      const ok = (a: Point, b: Point) => space.segmentOk(net.idx, bit, a, b, half);
      let pts = run.nodes.map((idx) => nodePoint(grid, idx));
      // Legs from the end nodes to the pads' centers (escapes must keep theirs).
      const legs = (from: Point, chain: Point[]) => {
        let prev = from;
        for (const p of chain) {
          if (!ok(prev, p)) return false;
          prev = p;
        }
        return true;
      };
      if (r === 0 && first?.attach) {
        if (legs(pts[0]!, first.attach)) pts = [...first.attach.slice().reverse(), ...pts];
        else if (first.escape) return false;
      }
      if (r === runs.length - 1 && last?.attach) {
        if (legs(pts[pts.length - 1]!, last.attach)) pts = [...pts, ...last.attach];
        else if (last.escape) return false;
      }
      pts = simplifyRun(pts, ok);
      if (pts.length < 2) continue;
      for (let i = 0; i + 1 < pts.length; i++) if (!ok(pts[i]!, pts[i + 1]!)) return false;
      tracks.push({ net: net.name, layer, width: net.width, points: pts });
    }
    const vias: LayoutVia[] = [];
    for (const idx of viaNodes) {
      const p = nodePoint(grid, idx);
      if (!space.viaOk(net.idx, p, this.viaRadius)) return false;
      vias.push({ net: net.name, x: p[0], y: p[1] });
    }
    if (!tracks.length && !vias.length) return false;

    // Add the copper.
    const rec: RouteRec = { id: this.routes.length, net, tracks, vias, cus: [], items: [], terms: [], alive: true, group: -1 };
    for (const t of tracks) {
      const bit = layerBit(t.layer);
      const L = t.layer === "top" ? 0 : 1;
      const index = this.nextItemIndex++;
      for (let i = 0; i + 1 < t.points.length; i++) {
        const a = t.points[i]!;
        const b = t.points[i + 1]!;
        const shape = makeShape([a, b], half);
        const cu = space.add(net.idx, bit, shape, true);
        rec.cus.push(cu);
        this.rasterSoft(cu);
        rec.items.push({ kind: "track", net: net.name, layers: [t.layer], shape, index, anchors: [a, b] });
        // Nodes along the centerline: later connections of this net may tee in here.
        const len = dist(a, b);
        const steps = Math.max(1, Math.ceil(len / (grid.g / 2)));
        let lastIdx = -1;
        for (let k = 0; k <= steps; k++) {
          const p: Point = [a[0] + ((b[0] - a[0]) * k) / steps, a[1] + ((b[1] - a[1]) * k) / steps];
          const idx = nearestNode(grid, p);
          if (idx === lastIdx) continue;
          lastIdx = idx;
          const q = nodePoint(grid, idx);
          if (pointSegmentDistance(q, a, b) <= half * 0.5) rec.terms.push({ state: L * n + idx, cost: 0, attach: null });
        }
      }
    }
    for (const v of vias) {
      const p: Point = [v.x, v.y];
      const shape = makeShape([p], this.viaRadius);
      const cu = space.add(net.idx, TOP | BOTTOM, shape, true);
      rec.cus.push(cu);
      this.rasterSoft(cu);
      rec.items.push({ kind: "via", net: net.name, layers: ["top", "bottom"], shape, index: this.nextItemIndex++, anchors: [p] });
      const idx = nearestNode(grid, p);
      rec.terms.push({ state: idx, cost: 0, attach: null }, { state: n + idx, cost: 0, attach: null });
    }
    net.routes.push(rec);
    this.routes.push(rec);
    this.regroup(net);
    return true;
  }

  // -------------------------------------------------------------------------------------------
  // All connections

  run(onProgress?: (done: number, total: number) => void): void {
    const total = this.conns.length;
    let reported = 0;
    const progress = () => {
      if (!onProgress) return;
      const done = this.made();
      if (done > reported) {
        reported = done;
        onProgress(done, total);
      }
    };
    const queue = this.conns.slice().sort((a, b) => a.length - b.length || (a.net.name < b.net.name ? -1 : a.net.name > b.net.name ? 1 : 0) || a.id - b.id);
    const enqueued = new Set(queue.map((c) => c.id));
    for (let pass = 0; pass < PASSES && !this.timedOut; pass++) {
      while (queue.length) {
        if (Date.now() >= this.deadline) {
          this.timedOut = true;
          break;
        }
        const c = queue.shift()!;
        enqueued.delete(c.id);
        if (this.connected(c)) {
          c.status = "routed";
          continue;
        }
        // A clear path near the connection; else, unless fixed copper leaves no way at all, the
        // cheapest path that may cross other nets' router copper (clear when one exists: it costs no
        // penalty), ripping up what it crosses; else, with no rip-ups left, a clear path anywhere.
        let res: boolean | "timeout" = c.impossibleAt === c.net.version ? false : this.tryRoute(c, false, ["local"]);
        if (res === false) {
          const possible = this.possible(c);
          if (possible !== true) res = possible;
        }
        if (res === false && c.impossibleAt === c.net.version) {
          // Nothing to try.
        } else if (res === false && !(this.ripBudget > 0 && c.ripsCaused < MAX_CONN_RIPS)) res = this.tryRoute(c, false, ["full"]);
        else if (res === false) {
          const before = new Set(this.conns.filter((x) => x.status === "routed" && this.connected(x)).map((x) => x.id));
          res = this.tryRoute(c, true, ["local", "full"]);
          // Connections the rip-up undid go back in the queue.
          for (const x of this.conns) {
            if (before.has(x.id) && !this.connected(x) && !enqueued.has(x.id)) {
              x.status = "pending";
              queue.push(x);
              enqueued.add(x.id);
            }
          }
        }
        if (res === "timeout") {
          this.timedOut = true;
          break;
        }
        c.status = res ? "routed" : "failed";
        progress();
      }
      if (this.timedOut) break;
      const failed = this.conns.filter((c) => c.status === "failed" && !this.connected(c));
      if (!failed.length) break;
      for (const c of failed) {
        queue.push(c);
        enqueued.add(c.id);
      }
    }
    if (onProgress && reported < total) {
      const done = this.made();
      if (done > reported) onProgress(done, total);
    }
  }

  result(layout: Layout, ms: number): RouteResult {
    const tracks: LayoutTrack[] = [];
    const vias: LayoutVia[] = [];
    for (const r of this.routes) {
      if (!r.alive) continue;
      tracks.push(...r.tracks);
      vias.push(...r.vias);
    }
    const padId = (i: number) => {
      const p = this.board.pads[i]!;
      return `${p.ref}.${p.number}`;
    };
    // What's still missing, shaped like the ratsnest: a spanning tree over the groups still apart.
    const failed: RouteResult["failed"] = [];
    for (const net of this.nets) {
      const byGroup = new Map<number, number[]>();
      net.islands.forEach((isl, i) => {
        const g = net.groupOf[i]!;
        if (!byGroup.has(g)) byGroup.set(g, []);
        byGroup.get(g)!.push(...isl.pads);
      });
      if (byGroup.size < 2) continue;
      for (const e of spanningTree([...byGroup.values()], this.board)) failed.push({ net: net.name, from: padId(e.pa), to: padId(e.pb) });
    }
    return {
      layout: { ...layout, tracks: [...layout.tracks, ...tracks], vias: [...layout.vias, ...vias] },
      routed: this.conns.length - failed.length,
      failed,
      ms,
      timedOut: this.timedOut,
    };
  }
}
