import type { CrossSection, Manifold } from "manifold-3d";
import type { Kernel } from "./kernel.js";

/*
 * The modeling API a model receives as `cad` (README.md is its reference). Our own names and
 * rules, on top of a mesh kernel:
 * - millimeters and degrees; Z is up and the XY plane is the build plate;
 * - solids sit on the plate by default: centered on X and Y, bottom at z = 0 (`center: "xy"`);
 *   spheres and tori are centered on all three axes;
 * - sketches are 2D, centered on the origin by default, and become solids with extrude or revolve;
 * - every function takes one object of named arguments, and a wrong name says which are allowed.
 */

export class CadError extends Error {
  override name = "CadError";
}

export type Vec2 = [number, number];
export type Vec3 = [number, number, number];

/** A box around a solid or sketch, in millimeters. */
export type Box3 = { min: Vec3; max: Vec3; size: Vec3; center: Vec3 };
export type Box2 = { min: Vec2; max: Vec2; size: Vec2; center: Vec2 };

type Owned = { delete(): void };

/** Holds every kernel object a run makes, so one call frees them all when the run ends. */
export class Arena {
  private readonly owned: Owned[] = [];
  track<T extends Owned>(value: T): T {
    this.owned.push(value);
    return value;
  }
  dispose(): void {
    for (const value of this.owned.splice(0)) {
      try {
        value.delete();
      } catch {
        // Already freed.
      }
    }
  }
}

type Ctx = { k: Kernel; arena: Arena };

/** A round shape's size: radius or diameter (or r, d). */
type Round = { radius?: number; r?: number; diameter?: number; d?: number };

// ── Argument checks ────────────────────────────────────────────────────────────────────────────

type Args = Record<string, unknown>;

function describe(value: unknown): string {
  if (value === undefined) return "nothing";
  if (value === null) return "null";
  if (typeof value === "number") return Number.isNaN(value) ? "NaN" : String(value);
  if (typeof value === "string") return JSON.stringify(value);
  if (Array.isArray(value)) return `[${value.map(describe).join(", ")}]`;
  if (value instanceof Solid) return "a solid";
  if (value instanceof Sketch) return "a sketch";
  if (typeof value === "function") return "a function";
  return typeof value === "object" ? "an object" : String(value);
}

function isPlainObject(value: unknown): value is Args {
  return typeof value === "object" && value !== null && !Array.isArray(value) && !(value instanceof Solid) && !(value instanceof Sketch);
}

/**
 * Reads one call's named arguments. `allowed` lists every name, with short aliases as
 * "radius|r". A non-object first argument goes to `positional` when the function has one.
 */
function readArgs(fn: string, raw: unknown, allowed: string[], positional?: string): Args {
  const names = new Map<string, string>();
  for (const entry of allowed) {
    const [main, ...aliases] = entry.split("|");
    names.set(main!, main!);
    for (const alias of aliases) names.set(alias, main!);
  }
  if (raw === undefined) return {};
  if (!isPlainObject(raw)) {
    if (positional) return { [positional]: raw };
    throw new CadError(`${fn}: pass an object of named arguments, such as ${fn}({ ${allowed[0]!.split("|")[0]}: … }). Allowed: ${allowedList(allowed)}.`);
  }
  const out: Args = {};
  for (const [key, value] of Object.entries(raw)) {
    const main = names.get(key);
    if (!main) throw new CadError(`${fn}: unknown argument "${key}". Allowed: ${allowedList(allowed)}.`);
    if (main in out) throw new CadError(`${fn}: "${key}" repeats another argument; pass only one of ${allowed.find((a) => a.split("|")[0] === main)!.split("|").join(", ")}.`);
    if (value !== undefined) out[main] = value;
  }
  return out;
}

function allowedList(allowed: string[]): string {
  return allowed.map((entry) => {
    const [main, ...aliases] = entry.split("|");
    return aliases.length ? `${main} (or ${aliases.join(", ")})` : main;
  }).join(", ");
}

function num(fn: string, name: string, value: unknown, rule: "any" | "positive" | "nonnegative" = "any"): number {
  if (typeof value !== "number" || !Number.isFinite(value)) {
    throw new CadError(`${fn}: ${name} must be a number, got ${describe(value)}.`);
  }
  if (rule === "positive" && value <= 0) throw new CadError(`${fn}: ${name} must be more than 0, got ${value}.`);
  if (rule === "nonnegative" && value < 0) throw new CadError(`${fn}: ${name} can't be negative, got ${value}.`);
  return value;
}

function int(fn: string, name: string, value: unknown, min: number): number {
  const n = num(fn, name, value);
  if (!Number.isInteger(n) || n < min) throw new CadError(`${fn}: ${name} must be a whole number of at least ${min}, got ${n}.`);
  return n;
}

function vec3(fn: string, name: string, value: unknown, rule: "any" | "positive" | "nonnegative" = "any"): Vec3 {
  if (typeof value === "number") {
    const n = num(fn, name, value, rule);
    return [n, n, n];
  }
  if (!Array.isArray(value) || value.length !== 3) {
    throw new CadError(`${fn}: ${name} must be [x, y, z] or one number, got ${describe(value)}.`);
  }
  return [num(fn, `${name}[0]`, value[0], rule), num(fn, `${name}[1]`, value[1], rule), num(fn, `${name}[2]`, value[2], rule)];
}

function vec2(fn: string, name: string, value: unknown, rule: "any" | "positive" | "nonnegative" = "any"): Vec2 {
  if (typeof value === "number") {
    const n = num(fn, name, value, rule);
    return [n, n];
  }
  if (!Array.isArray(value) || value.length !== 2) {
    throw new CadError(`${fn}: ${name} must be [x, y] or one number, got ${describe(value)}.`);
  }
  return [num(fn, `${name}[0]`, value[0], rule), num(fn, `${name}[1]`, value[1], rule)];
}

/** Vector arguments as (x, y, z), ([x, y, z]) or ({ x, y, z }). */
function vecArgs3(fn: string, args: unknown[]): Vec3 {
  const [a, b, c] = args;
  if (Array.isArray(a)) return vec3(fn, "the vector", a);
  if (isPlainObject(a)) {
    const o = readArgs(fn, a, ["x", "y", "z"]);
    return [o.x === undefined ? 0 : num(fn, "x", o.x), o.y === undefined ? 0 : num(fn, "y", o.y), o.z === undefined ? 0 : num(fn, "z", o.z)];
  }
  return [a === undefined ? 0 : num(fn, "x", a), b === undefined ? 0 : num(fn, "y", b), c === undefined ? 0 : num(fn, "z", c)];
}

function vecArgs2(fn: string, args: unknown[]): Vec2 {
  const [a, b] = args;
  if (Array.isArray(a)) return vec2(fn, "the vector", a);
  if (isPlainObject(a)) {
    const o = readArgs(fn, a, ["x", "y"]);
    return [o.x === undefined ? 0 : num(fn, "x", o.x), o.y === undefined ? 0 : num(fn, "y", o.y)];
  }
  return [a === undefined ? 0 : num(fn, "x", a), b === undefined ? 0 : num(fn, "y", b)];
}

function radiusOf(fn: string, args: Args, radiusKey = "radius", diameterKey = "diameter", required = true): number | undefined {
  const r = args[radiusKey];
  const d = args[diameterKey];
  if (r !== undefined && d !== undefined) throw new CadError(`${fn}: pass ${radiusKey} or ${diameterKey}, not both.`);
  if (r !== undefined) return num(fn, radiusKey, r, "positive");
  if (d !== undefined) return num(fn, diameterKey, d, "positive") / 2;
  if (required) throw new CadError(`${fn}: needs ${radiusKey} or ${diameterKey} (millimeters).`);
  return undefined;
}

/** The most sides a round shape may have, and the most copies a pattern may make. */
const MAX_SEGMENTS = 720;
const MAX_COPIES = 2000;

function segmentsOf(fn: string, args: Args): number {
  if (args.segments === undefined) return 0;
  const n = int(fn, "segments", args.segments, 3);
  if (n > MAX_SEGMENTS) throw new CadError(`${fn}: segments can be at most ${MAX_SEGMENTS}, got ${n}.`);
  return n;
}

function copyCount(fn: string, count: number): number {
  if (count > MAX_COPIES) throw new CadError(`${fn}: at most ${MAX_COPIES} copies, got ${count}.`);
  return count;
}

/** Which axes to center on: true = "xyz", false = "", or a string of axes. */
function centerAxes(fn: string, value: unknown, fallback: string): string {
  if (value === undefined) return fallback;
  if (value === true) return "xyz";
  if (value === false) return "";
  if (typeof value === "string" && /^[xyz]*$/.test(value)) return value;
  throw new CadError(`${fn}: center must be true, false or the axes to center on, such as "xy"; got ${describe(value)}.`);
}

function axisVector(fn: string, value: unknown): Vec3 {
  if (value === "x" || value === "X") return [1, 0, 0];
  if (value === "y" || value === "Y") return [0, 1, 0];
  if (value === "z" || value === "Z") return [0, 0, 1];
  const v = vec3(fn, "axis", value);
  if (v[0] === 0 && v[1] === 0 && v[2] === 0) throw new CadError(`${fn}: the axis can't be [0, 0, 0].`);
  return v;
}

// ── Solids ─────────────────────────────────────────────────────────────────────────────────────

type SolidInput = Solid | SolidInput[];

function flatSolids(fn: string, items: unknown[], out: Solid[] = []): Solid[] {
  for (const item of items) {
    if (Array.isArray(item)) flatSolids(fn, item, out);
    else if (item instanceof Solid) out.push(item);
    else if (item instanceof Sketch) throw new CadError(`${fn}: got a sketch where a solid goes; extrude or revolve it first, such as sketch.extrude({ height: 5 }).`);
    else throw new CadError(`${fn}: expected solids, got ${describe(item)}.`);
  }
  return out;
}

function flatSketches(fn: string, items: unknown[], out: Sketch[] = []): Sketch[] {
  for (const item of items) {
    if (Array.isArray(item)) flatSketches(fn, item, out);
    else if (item instanceof Sketch) out.push(item);
    else if (item instanceof Solid) throw new CadError(`${fn}: got a solid where a sketch goes; sketches and solids don't mix in one operation.`);
    else throw new CadError(`${fn}: expected sketches, got ${describe(item)}.`);
  }
  return out;
}

function box3(min: Vec3, max: Vec3): Box3 {
  return {
    min,
    max,
    size: [max[0] - min[0], max[1] - min[1], max[2] - min[2]],
    center: [(min[0] + max[0]) / 2, (min[1] + max[1]) / 2, (min[2] + max[2]) / 2],
  };
}

/** A 3D shape: a closed, watertight solid. Every method returns a new solid. */
export class Solid {
  /** @internal */
  readonly m: Manifold;
  /** @internal */
  readonly ctx: Ctx;

  /** @internal */
  constructor(ctx: Ctx, m: Manifold) {
    this.ctx = ctx;
    this.m = ctx.arena.track(m);
  }

  private wrap(m: Manifold): Solid {
    return new Solid(this.ctx, m);
  }

  /** This solid joined with others. */
  add(...others: SolidInput[]): Solid {
    const list = flatSolids("add", others);
    if (!list.length) return this;
    return this.wrap(this.ctx.k.Manifold.union([this.m, ...list.map((s) => s.m)]));
  }

  /** Same as add. */
  union(...others: SolidInput[]): Solid {
    return this.add(...others);
  }

  /** This solid with others cut away. */
  subtract(...others: SolidInput[]): Solid {
    const list = flatSolids("subtract", others);
    if (!list.length) return this;
    const cutter = list.length === 1 ? list[0]!.m : this.ctx.arena.track(this.ctx.k.Manifold.union(list.map((s) => s.m)));
    return this.wrap(this.m.subtract(cutter));
  }

  /** Only what this solid shares with all the others. */
  intersect(...others: SolidInput[]): Solid {
    const list = flatSolids("intersect", others);
    if (!list.length) return this;
    return this.wrap(this.ctx.k.Manifold.intersection([this.m, ...list.map((s) => s.m)]));
  }

  /** Moves by (x, y, z), [x, y, z] or { x, y, z }, in millimeters. */
  translate(...args: unknown[]): Solid {
    const [x, y, z] = vecArgs3("translate", args);
    return this.wrap(this.m.translate([x, y, z]));
  }

  /** Same as translate. */
  move(...args: unknown[]): Solid {
    return this.translate(...args);
  }

  /** Turns by degrees about X, then Y, then Z, around the origin: (x, y, z), [x, y, z] or { x, y, z }. */
  rotate(...args: unknown[]): Solid {
    const [x, y, z] = vecArgs3("rotate", args);
    return this.wrap(this.m.rotate([x, y, z]));
  }

  rotateX(degrees: number): Solid {
    return this.wrap(this.m.rotate([num("rotateX", "degrees", degrees), 0, 0]));
  }

  rotateY(degrees: number): Solid {
    return this.wrap(this.m.rotate([0, num("rotateY", "degrees", degrees), 0]));
  }

  rotateZ(degrees: number): Solid {
    return this.wrap(this.m.rotate([0, 0, num("rotateZ", "degrees", degrees)]));
  }

  /** Scales by one factor or [x, y, z] factors, around the origin. */
  scale(factor: number | Vec3): Solid {
    const v = vec3("scale", "factor", factor);
    if (v.some((n) => n === 0)) throw new CadError("scale: a factor of 0 flattens the solid; use a small number or leave that axis at 1.");
    return this.wrap(this.m.scale(v));
  }

  /** Mirrors across the plane through the origin that faces an axis: "x", "y", "z" or a normal [x, y, z]. */
  mirror(axis: "x" | "y" | "z" | Vec3): Solid {
    return this.wrap(this.m.mirror(axisVector("mirror", axis)));
  }

  /** The convex hull: the shape a rubber sheet stretched over the solid would make. */
  hull(): Solid {
    return this.wrap(this.m.hull());
  }

  /** Moves the solid so its box is centered on the origin, on the given axes ("xyz" by default). */
  center(axes = "xyz"): Solid {
    const which = centerAxes("center", axes, "xyz");
    const b = this.bounds();
    return this.translate(
      which.includes("x") ? -b.center[0] : 0,
      which.includes("y") ? -b.center[1] : 0,
      which.includes("z") ? -b.center[2] : 0,
    );
  }

  /** Moves the solid up or down so its lowest point sits on the build plate (z = 0). */
  onPlate(): Solid {
    if (this.isEmpty()) return this;
    return this.translate(0, 0, -this.bounds().min[2]);
  }

  /** `count` copies, each `step` [x, y, z] from the last, joined. `center: true` centers the row on this solid. */
  linearPattern(options: { count: number; step: Vec3; center?: boolean }): Solid {
    const o = readArgs("linearPattern", options, ["count", "step", "center"]);
    if (o.count === undefined || o.step === undefined) throw new CadError("linearPattern: needs count and step, such as { count: 4, step: [10, 0, 0] }.");
    const count = copyCount("linearPattern", int("linearPattern", "count", o.count, 1));
    const step = vec3("linearPattern", "step", o.step);
    const shift = o.center === true ? -(count - 1) / 2 : 0;
    const copies: Manifold[] = [];
    for (let i = 0; i < count; i++) {
      const t = i + shift;
      copies.push(this.ctx.arena.track(this.m.translate([step[0] * t, step[1] * t, step[2] * t])));
    }
    return this.wrap(this.ctx.k.Manifold.union(copies));
  }

  /** `count` copies turned around an axis through the origin ("z" by default), over `angle` degrees (360 by default), joined. */
  polarPattern(options: { count: number; angle?: number; axis?: "x" | "y" | "z" }): Solid {
    const o = readArgs("polarPattern", options, ["count", "angle", "axis"]);
    if (o.count === undefined) throw new CadError("polarPattern: needs count, such as { count: 6 }.");
    const count = copyCount("polarPattern", int("polarPattern", "count", o.count, 1));
    const angle = o.angle === undefined ? 360 : num("polarPattern", "angle", o.angle);
    const axis = o.axis === undefined ? "z" : o.axis;
    if (axis !== "x" && axis !== "y" && axis !== "z") throw new CadError(`polarPattern: axis must be "x", "y" or "z", got ${describe(axis)}.`);
    const step = Math.abs(angle) >= 360 ? angle / count : count > 1 ? angle / (count - 1) : 0;
    const copies: Manifold[] = [];
    for (let i = 0; i < count; i++) {
      const a = step * i;
      copies.push(this.ctx.arena.track(this.m.rotate(axis === "x" ? [a, 0, 0] : axis === "y" ? [0, a, 0] : [0, 0, a])));
    }
    return this.wrap(this.ctx.k.Manifold.union(copies));
  }

  /** A grid of copies on the XY plane: count [columns, rows], step [x, y]. `center: true` centers the grid on this solid. */
  gridPattern(options: { count: Vec2; step: Vec2; center?: boolean }): Solid {
    const o = readArgs("gridPattern", options, ["count", "step", "center"]);
    if (o.count === undefined || o.step === undefined) throw new CadError("gridPattern: needs count and step, such as { count: [4, 3], step: [8, 8] }.");
    const [nx, ny] = vec2("gridPattern", "count", o.count);
    const cols = int("gridPattern", "count[0]", nx, 1);
    const rows = int("gridPattern", "count[1]", ny, 1);
    copyCount("gridPattern", cols * rows);
    const [sx, sy] = vec2("gridPattern", "step", o.step);
    const cx = o.center === true ? -(cols - 1) / 2 : 0;
    const cy = o.center === true ? -(rows - 1) / 2 : 0;
    const copies: Manifold[] = [];
    for (let i = 0; i < cols; i++) {
      for (let j = 0; j < rows; j++) copies.push(this.ctx.arena.track(this.m.translate([sx * (i + cx), sy * (j + cy), 0])));
    }
    return this.wrap(this.ctx.k.Manifold.union(copies));
  }

  /** The cross-section where the plane z = height cuts the solid, as a sketch. */
  slice(height = 0): Sketch {
    return new Sketch(this.ctx, this.m.slice(num("slice", "height", height)));
  }

  /** The solid's outline seen from above (its shadow on the plate), as a sketch. */
  project(): Sketch {
    return new Sketch(this.ctx, this.m.project());
  }

  /** The box around the solid: { min, max, size, center }, each [x, y, z]. */
  bounds(): Box3 {
    if (this.m.isEmpty()) return box3([0, 0, 0], [0, 0, 0]);
    const b = this.m.boundingBox();
    return box3([b.min[0], b.min[1], b.min[2]], [b.max[0], b.max[1], b.max[2]]);
  }

  /** Cubic millimeters. */
  volume(): number {
    return this.m.volume();
  }

  /** Square millimeters of surface. */
  area(): number {
    return this.m.surfaceArea();
  }

  isEmpty(): boolean {
    return this.m.isEmpty();
  }
}

// ── Sketches ───────────────────────────────────────────────────────────────────────────────────

type SketchInput = Sketch | SketchInput[];

function box2(min: Vec2, max: Vec2): Box2 {
  return { min, max, size: [max[0] - min[0], max[1] - min[1]], center: [(min[0] + max[0]) / 2, (min[1] + max[1]) / 2] };
}

/** A flat 2D shape on the XY plane. Extrude or revolve it into a solid. */
export class Sketch {
  /** @internal */
  readonly cs: CrossSection;
  /** @internal */
  readonly ctx: Ctx;

  /** @internal */
  constructor(ctx: Ctx, cs: CrossSection) {
    this.ctx = ctx;
    this.cs = ctx.arena.track(cs);
  }

  private wrap(cs: CrossSection): Sketch {
    return new Sketch(this.ctx, cs);
  }

  /** Pushes the sketch up along Z into a solid: extrude(height) or extrude({ height, twist, scaleTop, center }). */
  extrude(options: number | { height?: number; h?: number; twist?: number; scaleTop?: number | Vec2; center?: boolean }): Solid {
    const o = readArgs("extrude", options, ["height|h", "twist", "scaleTop", "center"], "height");
    if (o.height === undefined) throw new CadError("extrude: needs height, such as sketch.extrude({ height: 10 }).");
    const height = num("extrude", "height", o.height, "positive");
    const twist = o.twist === undefined ? 0 : num("extrude", "twist", o.twist);
    const scaleTop = o.scaleTop === undefined ? [1, 1] : vec2("extrude", "scaleTop", o.scaleTop, "nonnegative");
    const divisions = twist !== 0 ? Math.max(1, Math.ceil(Math.abs(twist) / 5)) : 0;
    const center = o.center === true;
    return new Solid(this.ctx, this.cs.extrude(height, divisions, twist, scaleTop as Vec2, center));
  }

  /**
   * Spins the sketch around its Y axis into a solid around Z: the sketch's x is the radius and
   * its y the height. revolve() or revolve({ angle, segments }). Keep the sketch at x ≥ 0.
   */
  revolve(options?: { angle?: number; segments?: number }): Solid {
    const o = readArgs("revolve", options, ["angle", "segments"], "angle");
    const angle = o.angle === undefined ? 360 : num("revolve", "angle", o.angle, "positive");
    if (angle > 360) throw new CadError(`revolve: angle can be at most 360 degrees, got ${angle}.`);
    const b = this.bounds();
    if (!this.cs.isEmpty() && b.min[0] < -1e-6) {
      throw new CadError(`revolve: the sketch reaches x = ${round(b.min[0])}; keep it at x ≥ 0 (x is the distance from the axis).`);
    }
    return new Solid(this.ctx, this.cs.revolve(segmentsOf("revolve", o), angle));
  }

  add(...others: SketchInput[]): Sketch {
    const list = flatSketches("add", others);
    if (!list.length) return this;
    return this.wrap(this.ctx.k.CrossSection.union([this.cs, ...list.map((s) => s.cs)]));
  }

  union(...others: SketchInput[]): Sketch {
    return this.add(...others);
  }

  subtract(...others: SketchInput[]): Sketch {
    const list = flatSketches("subtract", others);
    if (!list.length) return this;
    return this.wrap(this.ctx.k.CrossSection.difference([this.cs, ...list.map((s) => s.cs)]));
  }

  intersect(...others: SketchInput[]): Sketch {
    const list = flatSketches("intersect", others);
    if (!list.length) return this;
    return this.wrap(this.ctx.k.CrossSection.intersection([this.cs, ...list.map((s) => s.cs)]));
  }

  /** Moves by (x, y), [x, y] or { x, y }. */
  translate(...args: unknown[]): Sketch {
    const [x, y] = vecArgs2("translate", args);
    return this.wrap(this.cs.translate([x, y]));
  }

  move(...args: unknown[]): Sketch {
    return this.translate(...args);
  }

  /** Turns counterclockwise by degrees around the origin. */
  rotate(degrees: number): Sketch {
    return this.wrap(this.cs.rotate(num("rotate", "degrees", degrees)));
  }

  scale(factor: number | Vec2): Sketch {
    const v = vec2("scale", "factor", factor);
    if (v.some((n) => n === 0)) throw new CadError("scale: a factor of 0 flattens the sketch.");
    return this.wrap(this.cs.scale(v));
  }

  /** Mirrors across the line through the origin that faces an axis: "x" flips x, "y" flips y. */
  mirror(axis: "x" | "y" | Vec2): Sketch {
    const name = typeof axis === "string" ? axis.toLowerCase() : null;
    if (name !== null && name !== "x" && name !== "y") throw new CadError(`mirror: axis must be "x", "y" or [x, y], got ${describe(axis)}.`);
    const v: Vec2 = name === "x" ? [1, 0] : name === "y" ? [0, 1] : vec2("mirror", "axis", axis);
    if (v[0] === 0 && v[1] === 0) throw new CadError("mirror: the axis can't be [0, 0].");
    return this.wrap(this.cs.mirror(v));
  }

  /** Grows (positive) or shrinks (negative) the outline by a distance; corners "round" (default), "sharp" or "miter". */
  offset(distance: number, options?: { corners?: "round" | "sharp" | "miter" }): Sketch {
    const d = num("offset", "distance", distance);
    const o = readArgs("offset", options, ["corners"]);
    const corners = o.corners ?? "round";
    if (corners !== "round" && corners !== "sharp" && corners !== "miter") {
      throw new CadError(`offset: corners must be "round", "sharp" or "miter", got ${describe(corners)}.`);
    }
    return this.wrap(this.cs.offset(d, corners === "round" ? "Round" : corners === "miter" ? "Miter" : "Square"));
  }

  hull(): Sketch {
    return this.wrap(this.cs.hull());
  }

  /** Centers the sketch's box on the origin. */
  center(): Sketch {
    const b = this.bounds();
    return this.translate(-b.center[0], -b.center[1]);
  }

  linearPattern(options: { count: number; step: Vec2; center?: boolean }): Sketch {
    const o = readArgs("linearPattern", options, ["count", "step", "center"]);
    if (o.count === undefined || o.step === undefined) throw new CadError("linearPattern: needs count and step, such as { count: 4, step: [10, 0] }.");
    const count = copyCount("linearPattern", int("linearPattern", "count", o.count, 1));
    const step = vec2("linearPattern", "step", o.step);
    const shift = o.center === true ? -(count - 1) / 2 : 0;
    const copies: CrossSection[] = [];
    for (let i = 0; i < count; i++) copies.push(this.ctx.arena.track(this.cs.translate([step[0] * (i + shift), step[1] * (i + shift)])));
    return this.wrap(this.ctx.k.CrossSection.union(copies));
  }

  polarPattern(options: { count: number; angle?: number }): Sketch {
    const o = readArgs("polarPattern", options, ["count", "angle"]);
    if (o.count === undefined) throw new CadError("polarPattern: needs count, such as { count: 6 }.");
    const count = copyCount("polarPattern", int("polarPattern", "count", o.count, 1));
    const angle = o.angle === undefined ? 360 : num("polarPattern", "angle", o.angle);
    const step = Math.abs(angle) >= 360 ? angle / count : count > 1 ? angle / (count - 1) : 0;
    const copies: CrossSection[] = [];
    for (let i = 0; i < count; i++) copies.push(this.ctx.arena.track(this.cs.rotate(step * i)));
    return this.wrap(this.ctx.k.CrossSection.union(copies));
  }

  gridPattern(options: { count: Vec2; step: Vec2; center?: boolean }): Sketch {
    const o = readArgs("gridPattern", options, ["count", "step", "center"]);
    if (o.count === undefined || o.step === undefined) throw new CadError("gridPattern: needs count and step, such as { count: [4, 3], step: [8, 8] }.");
    const [nx, ny] = vec2("gridPattern", "count", o.count);
    const cols = int("gridPattern", "count[0]", nx, 1);
    const rows = int("gridPattern", "count[1]", ny, 1);
    copyCount("gridPattern", cols * rows);
    const [sx, sy] = vec2("gridPattern", "step", o.step);
    const cx = o.center === true ? -(cols - 1) / 2 : 0;
    const cy = o.center === true ? -(rows - 1) / 2 : 0;
    const copies: CrossSection[] = [];
    for (let i = 0; i < cols; i++) {
      for (let j = 0; j < rows; j++) copies.push(this.ctx.arena.track(this.cs.translate([sx * (i + cx), sy * (j + cy)])));
    }
    return this.wrap(this.ctx.k.CrossSection.union(copies));
  }

  bounds(): Box2 {
    if (this.cs.isEmpty()) return box2([0, 0], [0, 0]);
    const b = this.cs.bounds();
    return box2([b.min[0], b.min[1]], [b.max[0], b.max[1]]);
  }

  /** Square millimeters. */
  area(): number {
    return this.cs.area();
  }

  isEmpty(): boolean {
    return this.cs.isEmpty();
  }
}

function round(n: number): number {
  return Math.round(n * 1000) / 1000;
}

// ── The cad object ─────────────────────────────────────────────────────────────────────────────

/** Nested lists of shapes and points as one list; a point ([x, y] or [x, y, z]) stays whole. */
function flatItems(items: unknown[], out: unknown[] = []): unknown[] {
  for (const item of items) {
    if (Array.isArray(item) && !item.every((v) => typeof v === "number")) flatItems(item, out);
    else out.push(item);
  }
  return out;
}

/** Moves a shape built centered on every axis so it starts at 0 on the axes it isn't centered on. */
function placeCentered(solid: Manifold, size: Vec3, axes: string): Manifold {
  const dx = axes.includes("x") ? 0 : size[0] / 2;
  const dy = axes.includes("y") ? 0 : size[1] / 2;
  const dz = axes.includes("z") ? 0 : size[2] / 2;
  return dx || dy || dz ? solid.translate([dx, dy, dz]) : solid;
}

function roundedRect(k: Kernel, arena: Arena, w: number, h: number, r: number): CrossSection {
  if (r <= 0) return k.CrossSection.square([w, h], true);
  const inner = arena.track(k.CrossSection.square([w - 2 * r, h - 2 * r], true));
  return inner.offset(r, "Round");
}

/** Creates the `cad` object a model receives. */
export function createCad(k: Kernel, arena: Arena) {
  const ctx: Ctx = { k, arena };
  const solid = (m: Manifold) => new Solid(ctx, m);
  const sketch = (cs: CrossSection) => new Sketch(ctx, cs);
  const t = <T extends Owned>(v: T) => arena.track(v);

  const cad = {
    /**
     * A box. box([x, y, z]) or box({ size, center, radius, edges }): `radius` rounds the four
     * vertical edges, or every edge with edges: "all".
     */
    box(options: Vec3 | number | { size: Vec3 | number; center?: boolean | string; radius?: number; edges?: "vertical" | "all" }): Solid {
      const o = readArgs("box", options, ["size", "center", "radius", "edges"], "size");
      if (o.size === undefined) throw new CadError("box: needs size, such as box({ size: [40, 30, 10] }).");
      const size = vec3("box", "size", o.size, "positive");
      const axes = centerAxes("box", o.center, "xy");
      const r = o.radius === undefined ? 0 : num("box", "radius", o.radius, "nonnegative");
      const edges = o.edges ?? "vertical";
      if (edges !== "vertical" && edges !== "all") throw new CadError(`box: edges must be "vertical" or "all", got ${describe(edges)}.`);
      let m: Manifold;
      if (r === 0) {
        m = t(k.Manifold.cube(size, true));
      } else if (edges === "vertical") {
        if (2 * r >= Math.min(size[0], size[1])) throw new CadError(`box: radius ${r} is too big for a ${size[0]} × ${size[1]} footprint; keep it under ${round(Math.min(size[0], size[1]) / 2)}.`);
        m = t(t(roundedRect(k, arena, size[0], size[1], r)).extrude(size[2], 0, 0, [1, 1], true));
      } else {
        if (2 * r >= Math.min(...size)) throw new CadError(`box: radius ${r} is too big for every edge of ${size.join(" × ")}; keep it under ${round(Math.min(...size) / 2)}.`);
        const ball = t(k.Manifold.sphere(r, 0));
        const corners: Manifold[] = [];
        for (const sx of [-1, 1]) {
          for (const sy of [-1, 1]) {
            for (const sz of [-1, 1]) corners.push(t(ball.translate([sx * (size[0] / 2 - r), sy * (size[1] / 2 - r), sz * (size[2] / 2 - r)])));
          }
        }
        m = t(k.Manifold.hull(corners));
      }
      return solid(placeCentered(m, size, axes));
    },

    /** A cylinder standing on the plate: cylinder({ radius | diameter, height, center, segments }). */
    cylinder(options: Round & { height?: number; h?: number; center?: boolean | string; segments?: number }): Solid {
      const o = readArgs("cylinder", options, ["radius|r", "diameter|d", "height|h", "center", "segments"]);
      const r = radiusOf("cylinder", o)!;
      if (o.height === undefined) throw new CadError("cylinder: needs height (millimeters).");
      const h = num("cylinder", "height", o.height, "positive");
      const axes = centerAxes("cylinder", o.center, "xy");
      return solid(placeCentered(t(k.Manifold.cylinder(h, r, r, segmentsOf("cylinder", o), true)), [2 * r, 2 * r, h], axes));
    },

    /** A cone or a cut cone: cone({ radius | diameter (bottom), topRadius | topDiameter (0 by default), height, center }). */
    cone(options: Round & { topRadius?: number; topDiameter?: number; height?: number; h?: number; center?: boolean | string; segments?: number }): Solid {
      const o = readArgs("cone", options, ["radius|r", "diameter|d", "topRadius", "topDiameter", "height|h", "center", "segments"]);
      const r = radiusOf("cone", o)!;
      if (o.topRadius !== undefined && o.topDiameter !== undefined) throw new CadError("cone: pass topRadius or topDiameter, not both.");
      const top = o.topRadius !== undefined ? num("cone", "topRadius", o.topRadius, "nonnegative") : o.topDiameter !== undefined ? num("cone", "topDiameter", o.topDiameter, "nonnegative") / 2 : 0;
      if (o.height === undefined) throw new CadError("cone: needs height (millimeters).");
      const h = num("cone", "height", o.height, "positive");
      const axes = centerAxes("cone", o.center, "xy");
      const big = Math.max(r, top);
      return solid(placeCentered(t(k.Manifold.cylinder(h, r, top, segmentsOf("cone", o), true)), [2 * big, 2 * big, h], axes));
    },

    /** A ball centered on the origin: sphere({ radius | diameter, center, segments }). */
    sphere(options: Round & { center?: boolean | string; segments?: number }): Solid {
      const o = readArgs("sphere", options, ["radius|r", "diameter|d", "center", "segments"]);
      const r = radiusOf("sphere", o)!;
      const axes = centerAxes("sphere", o.center, "xyz");
      return solid(placeCentered(t(k.Manifold.sphere(r, segmentsOf("sphere", o))), [2 * r, 2 * r, 2 * r], axes));
    },

    /** A round tube standing on the plate: tube({ radius | diameter (outside), innerRadius | innerDiameter | wall, height, center }). */
    tube(options: Round & { innerRadius?: number; innerDiameter?: number; wall?: number; height?: number; h?: number; center?: boolean | string; segments?: number }): Solid {
      const o = readArgs("tube", options, ["radius|r", "diameter|d", "innerRadius", "innerDiameter", "wall", "height|h", "center", "segments"]);
      const r = radiusOf("tube", o)!;
      const given = [o.innerRadius, o.innerDiameter, o.wall].filter((v) => v !== undefined).length;
      if (given !== 1) throw new CadError("tube: pass one of innerRadius, innerDiameter or wall.");
      const inner = o.innerRadius !== undefined ? num("tube", "innerRadius", o.innerRadius, "positive") : o.innerDiameter !== undefined ? num("tube", "innerDiameter", o.innerDiameter, "positive") / 2 : r - num("tube", "wall", o.wall, "positive");
      if (inner <= 0 || inner >= r) throw new CadError(`tube: the inside (radius ${round(inner)}) must be between 0 and the outside radius ${round(r)}.`);
      if (o.height === undefined) throw new CadError("tube: needs height (millimeters).");
      const h = num("tube", "height", o.height, "positive");
      const axes = centerAxes("tube", o.center, "xy");
      const ring = t(t(k.CrossSection.circle(r, segmentsOf("tube", o))).subtract(t(k.CrossSection.circle(inner, segmentsOf("tube", o)))));
      return solid(placeCentered(t(ring.extrude(h, 0, 0, [1, 1], true)), [2 * r, 2 * r, h], axes));
    },

    /** A ring lying on the XY plane, centered on the origin: torus({ radius (center of the ring), tube (radius of its cross-section) }). */
    torus(options: { radius?: number; r?: number; tube: number; segments?: number }): Solid {
      const o = readArgs("torus", options, ["radius|r", "tube", "segments"]);
      if (o.radius === undefined || o.tube === undefined) throw new CadError("torus: needs radius and tube, such as torus({ radius: 20, tube: 3 }).");
      const r = num("torus", "radius", o.radius, "positive");
      const tube = num("torus", "tube", o.tube, "positive");
      if (tube >= r) throw new CadError(`torus: tube (${tube}) must be smaller than radius (${r}).`);
      const circle = t(t(k.CrossSection.circle(tube, 0)).translate([r, 0]));
      return solid(circle.revolve(segmentsOf("torus", o), 360));
    },

    /** A rectangle, centered: rect([w, h]) or rect({ size, center, radius }), `radius` rounding its corners. */
    rect(options: Vec2 | number | { size: Vec2 | number; center?: boolean; radius?: number }): Sketch {
      const o = readArgs("rect", options, ["size", "center", "radius"], "size");
      if (o.size === undefined) throw new CadError("rect: needs size, such as rect({ size: [30, 20] }).");
      const [w, h] = vec2("rect", "size", o.size, "positive");
      const r = o.radius === undefined ? 0 : num("rect", "radius", o.radius, "nonnegative");
      if (2 * r >= Math.min(w, h)) throw new CadError(`rect: radius ${r} is too big for ${w} × ${h}; keep it under ${round(Math.min(w, h) / 2)}.`);
      const cs = roundedRect(k, arena, w, h, r);
      const centered = o.center === undefined ? true : o.center === true;
      return sketch(centered ? cs : t(cs).translate([w / 2, h / 2]));
    },

    /** A circle centered on the origin: circle({ radius | diameter, segments }). */
    circle(options: Round & { segments?: number }): Sketch {
      const o = readArgs("circle", options, ["radius|r", "diameter|d", "segments"]);
      return sketch(k.CrossSection.circle(radiusOf("circle", o)!, segmentsOf("circle", o)));
    },

    /** An ellipse centered on the origin: ellipse({ size: [w, h] }). */
    ellipse(options: { size: Vec2; segments?: number }): Sketch {
      const o = readArgs("ellipse", options, ["size", "segments"], "size");
      if (o.size === undefined) throw new CadError("ellipse: needs size, such as ellipse({ size: [30, 20] }).");
      const [w, h] = vec2("ellipse", "size", o.size, "positive");
      const r = Math.max(w, h) / 2;
      return sketch(t(k.CrossSection.circle(r, segmentsOf("ellipse", o))).scale([w / 2 / r, h / 2 / r]));
    },

    /** A closed outline through points: polygon([[x, y], …]) or polygon({ points }). */
    polygon(options: Vec2[] | { points: Vec2[] }): Sketch {
      const o = readArgs("polygon", options, ["points"], "points");
      if (!Array.isArray(o.points) || o.points.length < 3) throw new CadError(`polygon: needs at least 3 points [[x, y], …], got ${describe(o.points)}.`);
      const points = o.points.map((p, i) => vec2("polygon", `points[${i}]`, p));
      return sketch(new k.CrossSection([points], "EvenOdd"));
    },

    /** A regular polygon centered on the origin: regularPolygon({ sides, radius | diameter (to the corners) | acrossFlats }). */
    regularPolygon(options: Round & { sides: number; acrossFlats?: number }): Sketch {
      const o = readArgs("regularPolygon", options, ["sides", "radius|r", "diameter|d", "acrossFlats"]);
      if (o.sides === undefined) throw new CadError("regularPolygon: needs sides, such as regularPolygon({ sides: 6, acrossFlats: 5.5 }).");
      const sides = int("regularPolygon", "sides", o.sides, 3);
      let r: number;
      if (o.acrossFlats !== undefined) {
        if (o.radius !== undefined || o.diameter !== undefined) throw new CadError("regularPolygon: pass radius, diameter or acrossFlats, only one.");
        r = num("regularPolygon", "acrossFlats", o.acrossFlats, "positive") / 2 / Math.cos(Math.PI / sides);
      } else {
        r = radiusOf("regularPolygon", o)!;
      }
      const points: Vec2[] = [];
      // A flat edge at the bottom, so hexagons lie the way nuts usually do.
      const start = -Math.PI / 2 + Math.PI / sides;
      for (let i = 0; i < sides; i++) {
        const a = start + (2 * Math.PI * i) / sides;
        points.push([r * Math.cos(a), r * Math.sin(a)]);
      }
      return sketch(new k.CrossSection([points]));
    },

    /** A slot with round ends along X, centered: slot({ length (end to end), width }). */
    slot(options: { length: number; width: number }): Sketch {
      const o = readArgs("slot", options, ["length", "width"]);
      if (o.length === undefined || o.width === undefined) throw new CadError("slot: needs length and width, such as slot({ length: 12, width: 4 }).");
      const length = num("slot", "length", o.length, "positive");
      const width = num("slot", "width", o.width, "positive");
      if (width > length) throw new CadError(`slot: width (${width}) can't be more than length (${length}).`);
      const r = width / 2;
      const end = t(k.CrossSection.circle(r, 0));
      const ends = [t(end.translate([-(length / 2 - r), 0])), t(end.translate([length / 2 - r, 0]))];
      return sketch(k.CrossSection.hull(ends));
    },

    /** Joins solids (or sketches) into one. */
    union(...items: unknown[]): Solid | Sketch {
      return combine("union", items);
    },

    /** The first solid (or sketch) with every other one cut away. */
    subtract(...items: unknown[]): Solid | Sketch {
      return combine("subtract", items);
    },

    /** What all the solids (or sketches) share. */
    intersect(...items: unknown[]): Solid | Sketch {
      return combine("intersect", items);
    },

    /** The convex hull of solids, sketches or points ([x, y, z] for solids, [x, y] for sketches). */
    hull(...items: unknown[]): Solid | Sketch {
      const flat = flatItems(items);
      if (!flat.length) throw new CadError("hull: needs solids, sketches or points.");
      const first = flat[0];
      if (first instanceof Sketch || (Array.isArray(first) && first.length === 2)) {
        const sketches = flat.filter((item): item is Sketch => item instanceof Sketch).map((s) => s.cs);
        const points = flat.filter((item) => !(item instanceof Sketch)).map((p, i) => vec2("hull", `point ${i}`, p));
        if (sketches.length && points.length) throw new CadError("hull: pass sketches or points, not both.");
        if (points.length) {
          if (points.length < 3) throw new CadError("hull: needs at least 3 points.");
          return sketch(k.CrossSection.hull([points]));
        }
        return sketch(k.CrossSection.hull(sketches));
      }
      const parts: (Manifold | Vec3)[] = flat.map((item, i) => {
        if (item instanceof Solid) return item.m;
        if (item instanceof Sketch) throw new CadError("hull: pass solids or sketches, not both.");
        return vec3("hull", `point ${i}`, item);
      });
      return solid(k.Manifold.hull(parts));
    },
  };

  function combine(fn: "union" | "subtract" | "intersect", items: unknown[]): Solid | Sketch {
    const flat = flatItems(items);
    if (!flat.length) throw new CadError(`${fn}: needs at least one solid or sketch.`);
    if (flat[0] instanceof Sketch) {
      const list = flatSketches(fn, flat);
      const [first, ...rest] = list;
      return fn === "union" ? first!.add(...rest) : fn === "subtract" ? first!.subtract(...rest) : first!.intersect(...rest);
    }
    const list = flatSolids(fn, flat);
    const [first, ...rest] = list;
    return fn === "union" ? first!.add(...rest) : fn === "subtract" ? first!.subtract(...rest) : first!.intersect(...rest);
  }

  return cad;
}

export type Cad = ReturnType<typeof createCad>;
