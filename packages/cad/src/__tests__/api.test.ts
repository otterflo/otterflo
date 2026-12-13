import { afterEach, beforeAll, describe, expect, it } from "vitest";
import { Arena, CadError, createCad, Sketch, Solid, type Cad } from "../api.js";
import { loadKernel } from "../kernel.js";

let cad: Cad;
let arena: Arena;

beforeAll(async () => {
  arena = new Arena();
  cad = createCad(await loadKernel(), arena);
});

afterEach(() => {
  arena.dispose();
});

const close = (a: number, b: number, tolerance = 1e-6) => expect(Math.abs(a - b)).toBeLessThanOrEqual(tolerance * Math.max(1, Math.abs(b)));

describe("primitives", () => {
  it("a box sits on the plate, centered on X and Y", () => {
    const box = cad.box({ size: [40, 30, 10] });
    expect(box.bounds().min).toEqual([-20, -15, 0]);
    expect(box.bounds().max).toEqual([20, 15, 10]);
    close(box.volume(), 12000);
  });

  it("center chooses the axes", () => {
    expect(cad.box({ size: 10, center: true }).bounds().min).toEqual([-5, -5, -5]);
    expect(cad.box({ size: 10, center: false }).bounds().min).toEqual([0, 0, 0]);
    expect(cad.box([10, 10, 10]).bounds().min).toEqual([-5, -5, 0]);
  });

  it("rounds a box's vertical edges, or every edge", () => {
    const sharp = cad.box({ size: [40, 30, 10] }).volume();
    const vertical = cad.box({ size: [40, 30, 10], radius: 3 });
    const all = cad.box({ size: [40, 30, 10], radius: 3, edges: "all" });
    expect(vertical.volume()).toBeLessThan(sharp);
    expect(all.volume()).toBeLessThan(vertical.volume());
    expect(vertical.bounds().size[0]).toBeCloseTo(40, 6);
  });

  it("cylinders, cones, spheres, tubes and tori have the right size", () => {
    const cylinder = cad.cylinder({ diameter: 20, height: 10 });
    expect(cylinder.bounds().min[2]).toBe(0);
    expect(cylinder.volume()).toBeGreaterThan(Math.PI * 100 * 10 * 0.99);
    expect(cylinder.volume()).toBeLessThan(Math.PI * 100 * 10);
    expect(cad.cylinder({ r: 5, h: 2 }).bounds().size).toEqual([10, 10, 2]);
    const cone = cad.cone({ radius: 10, height: 30 });
    expect(cone.volume()).toBeGreaterThan((Math.PI * 100 * 30) / 3 * 0.98);
    const sphere = cad.sphere({ radius: 10 });
    expect(sphere.bounds().center.map((v) => Math.round(v * 1e6) / 1e6)).toEqual([0, 0, 0]);
    const tube = cad.tube({ diameter: 20, wall: 2, height: 10 });
    expect(tube.volume()).toBeLessThan(Math.PI * (100 - 64) * 10);
    expect(tube.volume()).toBeGreaterThan(Math.PI * (100 - 64) * 10 * 0.97);
    const torus = cad.torus({ radius: 20, tube: 3 });
    expect(torus.bounds().size[0]).toBeCloseTo(46, 1);
  });
});

describe("booleans", () => {
  it("subtracts, joins and intersects", () => {
    const block = cad.box({ size: [20, 20, 20], center: true });
    const rod = cad.cylinder({ diameter: 10, height: 40, center: true });
    const drilled = block.subtract(rod);
    expect(drilled.volume()).toBeLessThan(8000 - Math.PI * 25 * 20 * 0.98);
    expect(drilled.volume()).toBeGreaterThan(8000 - Math.PI * 25 * 20 * 1.01);
    const joined = block.add(rod);
    expect(joined.bounds().size[2]).toBeCloseTo(40, 6);
    const shared = block.intersect(rod);
    expect(shared.bounds().size[2]).toBeCloseTo(20, 6);
    close(drilled.volume() + shared.volume(), block.volume(), 1e-6);
  });

  it("takes lists and the cad.* forms", () => {
    const a = cad.box({ size: 10 });
    const b = cad.box({ size: 10 }).translate(20, 0, 0);
    const c = cad.box({ size: 10 }).translate(40, 0, 0);
    close((cad.union(a, [b, c]) as Solid).volume(), 3000);
    close((cad.subtract(cad.box({ size: [60, 10, 10] }).translate(20, 0, 0), b) as Solid).volume(), 5000);
    close((cad.intersect(a, a.translate(5, 0, 0)) as Solid).volume(), 500);
  });

  it("says when a sketch is passed to a solid's boolean", () => {
    expect(() => cad.box({ size: 10 }).subtract(cad.circle({ radius: 2 }) as unknown as Solid)).toThrow(/extrude or revolve it first/);
  });
});

describe("transforms", () => {
  it("translates, rotates, mirrors and scales", () => {
    const box = cad.box({ size: [10, 20, 30], center: true });
    expect(box.translate([1, 2, 3]).bounds().center).toEqual([1, 2, 3]);
    expect(box.translate({ z: 5 }).bounds().center).toEqual([0, 0, 5]);
    const turned = box.rotateZ(90).bounds().size;
    expect(turned[0]).toBeCloseTo(20, 6);
    expect(turned[1]).toBeCloseTo(10, 6);
    expect(box.rotate(90, 0, 0).bounds().size[1]).toBeCloseTo(30, 6);
    const moved = cad.box({ size: 10, center: false }).translate(5, 0, 0);
    expect(moved.mirror("x").bounds().min[0]).toBeCloseTo(-15, 6);
    expect(box.scale(2).bounds().size).toEqual([20, 40, 60]);
    expect(box.scale([1, 1, 0.5]).bounds().size).toEqual([10, 20, 15]);
  });

  it("centers and drops onto the plate", () => {
    const box = cad.box({ size: 10 }).translate(7, 3, 9);
    expect(box.center().bounds().center).toEqual([0, 0, 0]);
    expect(box.onPlate().bounds().min[2]).toBe(0);
  });
});

describe("sketches", () => {
  it("extrudes rectangles, circles and polygons", () => {
    close(cad.rect({ size: [30, 20] }).extrude({ height: 5 }).volume(), 3000);
    close(cad.rect([30, 20]).extrude(5).volume(), 3000);
    const rounded = cad.rect({ size: [30, 20], radius: 4 });
    expect(rounded.area()).toBeLessThan(600);
    expect(rounded.area()).toBeGreaterThan(600 - (16 - Math.PI * 4) * 4 - 1);
    const triangle = cad.polygon([[0, 0], [10, 0], [0, 10]]);
    close(triangle.area(), 50);
    close(cad.polygon({ points: [[0, 0], [0, 10], [10, 0]] }).area(), 50);
    expect(cad.circle({ diameter: 10 }).extrude({ height: 4, center: true }).bounds().min[2]).toBe(-2);
  });

  it("revolves a profile around Z", () => {
    const ring = cad.rect({ size: [2, 4], center: false }).translate(10, 0).revolve();
    const b = ring.bounds();
    expect(b.size[0]).toBeCloseTo(24, 0);
    expect(b.size[2]).toBeCloseTo(4, 6);
    expect(() => cad.rect({ size: [4, 4] }).revolve()).toThrow(/keep it at x ≥ 0/);
  });

  it("makes slots, regular polygons and offsets", () => {
    const slot = cad.slot({ length: 12, width: 4 });
    expect(slot.bounds().size[0]).toBeCloseTo(12, 6);
    expect(slot.area()).toBeGreaterThan(8 * 4 + Math.PI * 4 * 0.97);
    const hex = cad.regularPolygon({ sides: 6, acrossFlats: 10 });
    expect(hex.bounds().size[1]).toBeCloseTo(10, 6);
    expect(cad.rect({ size: 10 }).offset(1).bounds().size[0]).toBeCloseTo(12, 6);
    expect(cad.rect({ size: 10 }).offset(-1).bounds().size[0]).toBeCloseTo(8, 6);
  });

  it("joins and cuts sketches", () => {
    const plate = cad.rect({ size: 20 }).subtract(cad.circle({ radius: 3 }));
    expect(plate).toBeInstanceOf(Sketch);
    expect(plate.area()).toBeLessThan(400 - Math.PI * 9 * 0.98);
    expect((cad.union(cad.rect({ size: 10 }), cad.rect({ size: 10 }).translate(10, 0)) as Sketch).bounds().size[0]).toBeCloseTo(20, 6);
  });
});

describe("patterns and hulls", () => {
  it("repeats in a row, around an axis and on a grid", () => {
    const peg = cad.cylinder({ diameter: 2, height: 5 });
    const row = peg.linearPattern({ count: 5, step: [10, 0, 0] });
    expect(row.bounds().size[0]).toBeCloseTo(42, 6);
    const centered = peg.linearPattern({ count: 5, step: [10, 0, 0], center: true });
    expect(centered.bounds().center[0]).toBeCloseTo(0, 6);
    const ring = peg.translate(20, 0, 0).polarPattern({ count: 6 });
    expect(ring.volume()).toBeCloseTo(peg.volume() * 6, 3);
    const grid = peg.gridPattern({ count: [3, 4], step: [5, 5], center: true });
    expect(grid.volume()).toBeCloseTo(peg.volume() * 12, 3);
    expect(cad.circle({ radius: 1 }).linearPattern({ count: 3, step: [5, 0] }).area()).toBeCloseTo(cad.circle({ radius: 1 }).area() * 3, 6);
  });

  it("hulls solids and points", () => {
    const hull = cad.hull(cad.sphere({ radius: 2 }), cad.sphere({ radius: 2 }).translate(20, 0, 0)) as Solid;
    expect(hull.bounds().size[0]).toBeCloseTo(24, 1);
    const tetra = cad.hull([0, 0, 0], [10, 0, 0], [0, 10, 0], [0, 0, 10]) as Solid;
    close(tetra.volume(), 1000 / 6, 1e-6);
    const triangle = cad.hull([0, 0], [10, 0], [0, 10]) as Sketch;
    close(triangle.area(), 50);
  });

  it("slices a solid into a sketch", () => {
    const cone = cad.cone({ radius: 10, height: 10 });
    const slice = cone.slice(5);
    expect(slice.bounds().size[0]).toBeCloseTo(10, 0);
  });
});

describe("errors name what's allowed", () => {
  it("unknown arguments", () => {
    expect(() => cad.box({ width: 10 } as never)).toThrow('box: unknown argument "width". Allowed: size, center, radius, edges.');
    expect(() => cad.cylinder({ radius: 2, length: 4 } as never)).toThrow(/cylinder: unknown argument "length". Allowed: radius \(or r\), diameter \(or d\), height \(or h\), center, segments\./);
  });

  it("missing and wrong values", () => {
    expect(() => cad.cylinder({ radius: 2 } as never)).toThrow("cylinder: needs height (millimeters).");
    expect(() => cad.cylinder({ height: 2 } as never)).toThrow("cylinder: needs radius or diameter (millimeters).");
    expect(() => cad.box({ size: [10, "a", 3] } as never)).toThrow('box: size[1] must be a number, got "a".');
    expect(() => cad.box({ size: [10, Number.NaN, 3] })).toThrow("box: size[1] must be a number, got NaN.");
    expect(() => cad.box({ size: -1 })).toThrow("box: size must be more than 0, got -1.");
    expect(() => cad.cylinder(5 as never)).toThrow(/cylinder: pass an object of named arguments/);
    expect(() => cad.cylinder({ radius: 2, diameter: 4, height: 1 })).toThrow("cylinder: pass radius or diameter, not both.");
    expect(() => cad.box({ size: 10 }).linearPattern({ count: 0, step: [1, 0, 0] })).toThrow(/count must be a whole number of at least 1/);
  });

  it("throws CadError", () => {
    try {
      cad.sphere({} as never);
    } catch (err) {
      expect(err).toBeInstanceOf(CadError);
    }
  });
});
