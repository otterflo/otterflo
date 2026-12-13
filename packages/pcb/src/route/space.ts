import { makeShape, pointInPolygon, shapeDistance, shapePolygonEdgeDistance, type Shape } from "../geometry.js";
import type { Box, Point } from "../types.js";
import { BLOCK } from "./grid.js";

/*
 * Every piece of copper on the board, in buckets for nearby lookups, and the exact checks the
 * router runs on the geometry it writes: a track segment or a via against other nets' copper
 * (rules.clearance), the board's edge (rules.edgeClearance) and keepouts. The grid search finds a
 * path; these checks have the last word on every segment and via it keeps.
 */

/** Extra room the router keeps beyond each rule, so rounding never trips the checks. */
export const MARGIN = 0.002;

export const TOP = 1;
export const BOTTOM = 2;

export interface Cu {
  id: number;
  /** Net index, or BLOCK for copper on no net (unconnected pins, holes). */
  net: number;
  /** TOP | BOTTOM bits. */
  layers: number;
  shape: Shape;
  /** The router's own copper (it may rip it up). */
  soft: boolean;
  alive: boolean;
  /** A surface-mount pad vias stay off, whatever its net (all but large thermal pads). */
  smd: boolean;
}

export interface KeepoutArea {
  layers: number;
  polygon: Point[];
  vias: boolean;
}

const BUCKET = 1;

export class Space {
  readonly items: Cu[] = [];
  private readonly buckets: number[][];
  private readonly bx: number;
  private readonly by: number;
  private readonly ox: number;
  private readonly oy: number;
  private seen: Uint32Array = new Uint32Array(64);
  private stamp = 0;

  constructor(
    box: Box,
    readonly outline: Point[],
    readonly keepouts: KeepoutArea[],
    readonly clearance: number,
    readonly edgeClearance: number,
  ) {
    this.ox = box.minX - 1;
    this.oy = box.minY - 1;
    this.bx = Math.max(1, Math.ceil((box.maxX - box.minX + 2) / BUCKET));
    this.by = Math.max(1, Math.ceil((box.maxY - box.minY + 2) / BUCKET));
    this.buckets = Array.from({ length: this.bx * this.by }, () => []);
  }

  private span(b: Box): [number, number, number, number] {
    const cl = (v: number, n: number) => Math.max(0, Math.min(n - 1, v));
    return [
      cl(Math.floor((b.minX - this.ox) / BUCKET), this.bx),
      cl(Math.floor((b.minY - this.oy) / BUCKET), this.by),
      cl(Math.floor((b.maxX - this.ox) / BUCKET), this.bx),
      cl(Math.floor((b.maxY - this.oy) / BUCKET), this.by),
    ];
  }

  add(net: number, layers: number, shape: Shape, soft: boolean, smd = false): Cu {
    const cu: Cu = { id: this.items.length, net, layers, shape, soft, alive: true, smd };
    this.items.push(cu);
    if (this.seen.length < this.items.length) {
      const next = new Uint32Array(this.seen.length * 2);
      next.set(this.seen);
      this.seen = next;
    }
    const [x0, y0, x1, y1] = this.span(shape.box);
    for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) this.buckets[y * this.bx + x]!.push(cu.id);
    return cu;
  }

  remove(cu: Cu): void {
    if (!cu.alive) return;
    cu.alive = false;
    const [x0, y0, x1, y1] = this.span(cu.shape.box);
    for (let y = y0; y <= y1; y++) {
      for (let x = x0; x <= x1; x++) {
        const list = this.buckets[y * this.bx + x]!;
        const at = list.indexOf(cu.id);
        if (at >= 0) list.splice(at, 1);
      }
    }
  }

  /** Every live item whose box meets `b`, each once. */
  query(b: Box, fn: (cu: Cu) => boolean | void): void {
    const s = ++this.stamp;
    if (s === 0xffffffff) {
      this.seen.fill(0);
      this.stamp = 1;
    }
    const [x0, y0, x1, y1] = this.span(b);
    for (let y = y0; y <= y1; y++) {
      for (let x = x0; x <= x1; x++) {
        for (const id of this.buckets[y * this.bx + x]!) {
          if (this.seen[id] === this.stamp) continue;
          this.seen[id] = this.stamp;
          const cu = this.items[id]!;
          if (cu.shape.box.minX > b.maxX || cu.shape.box.maxX < b.minX || cu.shape.box.minY > b.maxY || cu.shape.box.maxY < b.minY) continue;
          if (fn(cu) === false) return;
        }
      }
    }
  }

  private onBoard(s: Shape, ends: Point[], edgeRule: number): boolean {
    for (const p of ends) if (!pointInPolygon(p, this.outline)) return false;
    return shapePolygonEdgeDistance(s, this.outline) >= edgeRule + MARGIN;
  }

  private clearOfKeepouts(s: Shape, ends: Point[], layers: number, via: boolean): boolean {
    for (const k of this.keepouts) {
      if (via ? !k.vias : !(k.layers & layers)) continue;
      if (k.polygon.length < 3) continue;
      for (const p of ends) if (pointInPolygon(p, k.polygon)) return false;
      if (shapePolygonEdgeDistance(s, k.polygon) < MARGIN) return false;
    }
    return true;
  }

  private clearOfCopper(s: Shape, net: number, layers: number, via: boolean, hardOnly = false): boolean {
    const reach = this.clearance + MARGIN;
    const b = { minX: s.box.minX - reach, minY: s.box.minY - reach, maxX: s.box.maxX + reach, maxY: s.box.maxY + reach };
    let ok = true;
    this.query(b, (cu) => {
      if (!(cu.layers & layers) || (hardOnly && cu.soft)) return;
      const other = cu.net !== net || cu.net === BLOCK || (via && cu.smd);
      if (!other) return;
      if (shapeDistance(s, cu.shape) < reach) {
        ok = false;
        return false;
      }
    });
    return ok;
  }

  /**
   * A track segment of half-width `half` on one layer: clear of every rule? `hardOnly` leaves the
   * router's own copper out (it may move).
   */
  segmentOk(net: number, layer: number, a: Point, b: Point, half: number, hardOnly = false): boolean {
    const s = makeShape(a[0] === b[0] && a[1] === b[1] ? [a] : [a, b], half);
    const mid: Point = [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];
    const ends = [a, b, mid];
    return this.onBoard(s, ends, this.edgeClearance) && this.clearOfKeepouts(s, ends, layer, false) && this.clearOfCopper(s, net, layer, false, hardOnly);
  }

  /** Nets of the router's copper a track segment would come too close to (for rip-up). */
  softConflicts(net: number, layer: number, a: Point, b: Point, half: number, out: Set<number>): void {
    const s = makeShape(a[0] === b[0] && a[1] === b[1] ? [a] : [a, b], half);
    const reach = this.clearance + MARGIN;
    const box = { minX: s.box.minX - reach, minY: s.box.minY - reach, maxX: s.box.maxX + reach, maxY: s.box.maxY + reach };
    this.query(box, (cu) => {
      if (!cu.soft || cu.net === net || !(cu.layers & layer)) return;
      if (shapeDistance(s, cu.shape) < reach) out.add(cu.net);
    });
  }

  /** A via of radius `radius` at a point: clear of every rule, and off surface-mount pads? */
  viaOk(net: number, p: Point, radius: number): boolean {
    const s = makeShape([p], radius);
    return this.onBoard(s, [p], this.edgeClearance) && this.clearOfKeepouts(s, [p], TOP | BOTTOM, true) && this.clearOfCopper(s, net, TOP | BOTTOM, true);
  }
}
