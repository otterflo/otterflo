import { FREE, type Grid, type NodeRange } from "./grid.js";

/*
 * A* over the grid's nodes on both layers. Moves go to the 8 neighbors (0°, 45°, 90°: octilinear
 * tracks) or through a via to the other layer. A turn costs extra (90° more than 45°; sharper turns
 * aren't allowed), a via costs extra, and in rip-up mode a node held by another net's router copper
 * costs a penalty instead of being a wall. Sources and targets are sets of nodes, each with a cost
 * of its own (how far from a pad's center it is), so a path starts and ends where it enters copper
 * most cleanly.
 *
 * A state is `layer * n + node`. The direction a state was reached from is kept beside it (not part
 * of the state), the usual approximation that keeps the search small.
 */

/** Rasters for one width class: per layer, which net holds each node. */
export interface ClassRasters {
  hard: [Int16Array, Int16Array];
  soft: [Int16Array, Int16Array];
}

export interface Costs {
  bend45: number;
  bend90: number;
  via: number;
}

export interface Endpoint {
  state: number;
  cost: number;
}

export interface SearchRequest {
  net: number;
  track: ClassRasters;
  via: ClassRasters;
  sources: Endpoint[];
  targets: Endpoint[];
  window: NodeRange;
  /** Extra cost of a via at each node (vias crowding fine-pitch pads cost more). */
  viaExtra: Float32Array;
  /** Extra cost of entering each state: where connections fought over room before (rip-up history). */
  history: Float32Array;
  /** Rip-up mode: the extra cost of a node another net's router copper holds (Infinity: a wall). */
  penalty: ((owner: number) => number) | null;
  costs: Costs;
  deadline: number;
}

export type SearchResult = { kind: "found"; states: number[] } | { kind: "none" } | { kind: "timeout" };

// Directions, counterclockwise from east.
const DX = [1, 1, 0, -1, -1, -1, 0, 1];
const DY = [0, 1, 1, 1, 0, -1, -1, -1];
/** "Came from a via or a source": no turn cost on the next move. */
const NONE = 8;

class Heap {
  keys = new Float64Array(1024);
  vals = new Int32Array(1024);
  size = 0;

  clear(): void {
    this.size = 0;
  }

  push(key: number, val: number): void {
    if (this.size === this.keys.length) {
      const k = new Float64Array(this.size * 2);
      k.set(this.keys);
      this.keys = k;
      const v = new Int32Array(this.size * 2);
      v.set(this.vals);
      this.vals = v;
    }
    let i = this.size++;
    const keys = this.keys;
    const vals = this.vals;
    while (i > 0) {
      const p = (i - 1) >> 1;
      if (keys[p]! <= key) break;
      keys[i] = keys[p]!;
      vals[i] = vals[p]!;
      i = p;
    }
    keys[i] = key;
    vals[i] = val;
  }

  topKey(): number {
    return this.keys[0]!;
  }

  pop(): number {
    const keys = this.keys;
    const vals = this.vals;
    const top = vals[0]!;
    const n = --this.size;
    if (n > 0) {
      const key = keys[n]!;
      const val = vals[n]!;
      let i = 0;
      for (;;) {
        let c = 2 * i + 1;
        if (c >= n) break;
        if (c + 1 < n && keys[c + 1]! < keys[c]!) c++;
        if (keys[c]! >= key) break;
        keys[i] = keys[c]!;
        vals[i] = vals[c]!;
        i = c;
      }
      keys[i] = key;
      vals[i] = val;
    }
    return top;
  }
}

export class Searcher {
  private readonly g: Float32Array;
  private readonly parent: Int32Array;
  private readonly dir: Uint8Array;
  private readonly stamp: Uint32Array;
  private readonly tStamp: Uint32Array;
  private readonly tCost: Float32Array;
  private readonly heap = new Heap();
  private sid = 0;

  constructor(private readonly grid: Grid) {
    const states = grid.n * 2;
    this.g = new Float32Array(states);
    this.parent = new Int32Array(states);
    this.dir = new Uint8Array(states);
    this.stamp = new Uint32Array(states);
    this.tStamp = new Uint32Array(states);
    this.tCost = new Float32Array(states);
  }

  private queue: Int32Array | null = null;

  /**
   * Whether any target can reach any source at all, through nodes and vias only fixed copper
   * leaves free for this net (router copper ignored: rip-up could clear it). A flood fill with no
   * heap, so proving a connection impossible costs far less than a failing search.
   */
  reachable(req: Pick<SearchRequest, "net" | "track" | "via" | "sources" | "targets" | "deadline">): boolean | "timeout" {
    const { grid } = this;
    const { nx, ny, n } = grid;
    const { net, track, via } = req;
    const sid = ++this.sid;
    const seen = sid * 2;
    const { stamp, tStamp } = this;
    const queue = (this.queue ??= new Int32Array(n * 2));
    for (const s of req.sources) tStamp[s.state] = sid;
    let head = 0;
    let tail = 0;
    for (const t of req.targets) {
      if (stamp[t.state] === seen) continue;
      if (tStamp[t.state] === sid) return true;
      stamp[t.state] = seen;
      queue[tail++] = t.state;
    }
    const free = (v: number) => v === FREE || v === net;
    while (head < tail) {
      if ((head & 4095) === 0 && Date.now() > req.deadline) return "timeout";
      const s = queue[head++]!;
      const layer = s >= n ? 1 : 0;
      const idx = s - layer * n;
      const ix = idx % nx;
      const iy = (idx / nx) | 0;
      const hard = track.hard[layer];
      for (let d = 0; d < 8; d++) {
        const jx = ix + DX[d]!;
        const jy = iy + DY[d]!;
        if (jx < 0 || jy < 0 || jx >= nx || jy >= ny) continue;
        const j = jy * nx + jx;
        if (!free(hard[j]!)) continue;
        const t = layer * n + j;
        if (stamp[t] === seen) continue;
        if (tStamp[t] === sid) return true;
        stamp[t] = seen;
        queue[tail++] = t;
      }
      const other = 1 - layer;
      if (!free(track.hard[other][idx]!) || !free(via.hard[0][idx]!) || !free(via.hard[1][idx]!)) continue;
      const t = other * n + idx;
      if (stamp[t] === seen) continue;
      if (tStamp[t] === sid) return true;
      stamp[t] = seen;
      queue[tail++] = t;
    }
    return false;
  }

  run(req: SearchRequest): SearchResult {
    const { grid } = this;
    const { nx, n } = grid;
    const step = grid.g;
    const diag = grid.g * Math.SQRT2;
    const stepCost = [step, diag, step, diag, step, diag, step, diag];
    const { net, track, via, penalty, costs, history, window: win } = req;
    const sid = ++this.sid;
    const { g, parent, dir, stamp, tStamp, tCost, heap } = this;
    // stamp[state]: 2·sid while open in this search, 2·sid + 1 once expanded.
    const open = sid * 2;
    const shut = open + 1;
    heap.clear();

    // Targets, and the box the heuristic aims at.
    let tx0 = Infinity;
    let ty0 = Infinity;
    let tx1 = -Infinity;
    let ty1 = -Infinity;
    for (const t of req.targets) {
      const idx = t.state % n;
      const ix = idx % nx;
      const iy = (idx / nx) | 0;
      if (ix < win.x0 || ix > win.x1 || iy < win.y0 || iy > win.y1) continue;
      if (tStamp[t.state] !== sid || t.cost < tCost[t.state]!) {
        tStamp[t.state] = sid;
        tCost[t.state] = t.cost;
      }
      tx0 = Math.min(tx0, ix);
      ty0 = Math.min(ty0, iy);
      tx1 = Math.max(tx1, ix);
      ty1 = Math.max(ty1, iy);
    }
    if (tx0 === Infinity) return { kind: "none" };
    const h = (idx: number): number => {
      const ix = idx % nx;
      const iy = (idx / nx) | 0;
      const dx = ix < tx0 ? tx0 - ix : ix > tx1 ? ix - tx1 : 0;
      const dy = iy < ty0 ? ty0 - iy : iy > ty1 ? iy - ty1 : 0;
      return dx > dy ? (dx - dy) * step + dy * diag : (dy - dx) * step + dx * diag;
    };

    let best = Infinity;
    let bestState = -1;
    const relax = (t: number, cost: number, from: number, d: number): void => {
      const st = stamp[t]!;
      if (st === shut || (st === open && cost >= g[t]!)) return;
      stamp[t] = open;
      g[t] = cost;
      parent[t] = from;
      dir[t] = d;
      if (tStamp[t] === sid) {
        const total = cost + tCost[t]!;
        if (total < best) {
          best = total;
          bestState = t;
        }
      }
      heap.push(cost + h(t % n), t);
    };

    for (const s of req.sources) {
      const idx = s.state % n;
      const ix = idx % nx;
      const iy = (idx / nx) | 0;
      if (ix < win.x0 || ix > win.x1 || iy < win.y0 || iy > win.y1) continue;
      relax(s.state, s.cost, -1, NONE);
    }

    const hardV0 = via.hard[0];
    const hardV1 = via.hard[1];
    const softV0 = via.soft[0];
    const softV1 = via.soft[1];
    let pops = 0;
    while (heap.size > 0) {
      if (heap.topKey() >= best) break;
      const s = heap.pop();
      if (stamp[s] === shut) continue;
      stamp[s] = shut;
      if ((++pops & 2047) === 0 && Date.now() > req.deadline) return { kind: "timeout" };
      const layer = s >= n ? 1 : 0;
      const idx = s - layer * n;
      const ix = idx % nx;
      const iy = (idx / nx) | 0;
      const gs = g[s]!;
      const din = dir[s]!;
      const hard = track.hard[layer];
      const soft = track.soft[layer];
      const base = layer * n;

      for (let d = 0; d < 8; d++) {
        let turnCost = 0;
        if (din !== NONE) {
          const diff = Math.abs(d - din);
          const turn = diff > 4 ? 8 - diff : diff;
          if (turn >= 3) continue;
          turnCost = turn === 1 ? costs.bend45 : turn === 2 ? costs.bend90 : 0;
        }
        const jx = ix + DX[d]!;
        const jy = iy + DY[d]!;
        if (jx < win.x0 || jx > win.x1 || jy < win.y0 || jy > win.y1) continue;
        const j = jy * nx + jx;
        const hv = hard[j]!;
        if (hv !== FREE && hv !== net) continue;
        const sv = soft[j]!;
        let pen = 0;
        if (sv !== FREE && sv !== net) {
          if (!penalty) continue;
          pen = penalty(sv);
          if (pen === Infinity) continue;
        }
        relax(base + j, gs + stepCost[d]! + turnCost + pen + history[base + j]!, s, d);
      }

      // Through a via to the other layer.
      const other = 1 - layer;
      const ho = track.hard[other][idx]!;
      if (ho !== FREE && ho !== net) continue;
      const v0 = hardV0[idx]!;
      if (v0 !== FREE && v0 !== net) continue;
      const v1 = hardV1[idx]!;
      if (v1 !== FREE && v1 !== net) continue;
      let pen = 0;
      for (const sv of [track.soft[other][idx]!, softV0[idx]!, softV1[idx]!]) {
        if (sv === FREE || sv === net) continue;
        if (!penalty) {
          pen = Infinity;
          break;
        }
        pen = Math.max(pen, penalty(sv));
      }
      if (pen === Infinity) continue;
      relax(other * n + idx, gs + costs.via + req.viaExtra[idx]! + pen + history[other * n + idx]!, s, NONE);
    }

    if (bestState < 0) return { kind: "none" };
    const states: number[] = [];
    for (let s = bestState; s >= 0; s = parent[s]!) states.push(s);
    states.reverse();
    return { kind: "found", states };
  }
}
