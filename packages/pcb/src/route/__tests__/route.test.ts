import { describe, expect, it } from "vitest";
import { dist, makeShape, pointInPolygon, pointSegmentDistance, shapePolygonEdgeDistance } from "../../geometry.js";
import type { LayoutTrack, Point } from "../../types.js";
import { route } from "../index.js";
import { added, checkRouted, chip, makeBoard } from "./fixtures.js";

/*
 * The router on hand-built boards: one behavior per board, each result checked with the core's DRC
 * (clearance, edge clearance, keepouts, track width, unrouted) on top of what the test asserts.
 */

const clone = <T>(v: T): T => JSON.parse(JSON.stringify(v)) as T;
const octilinear = (a: Point, b: Point) => {
  const dx = Math.abs(b[0] - a[0]);
  const dy = Math.abs(b[1] - a[1]);
  return dx < 1e-6 || dy < 1e-6 || Math.abs(dx - dy) < 1e-6;
};
const segments = (tracks: LayoutTrack[]) => tracks.flatMap((t) => t.points.slice(1).map((p, i) => ({ track: t, a: t.points[i]!, b: p })));

describe("route", () => {
  it("joins two pads with one straight track, center to center", () => {
    const fx = makeBoard({ width: 20, height: 10, pads: chip("R1", 5, 5, null, "A").concat(chip("R2", 15, 5, "A", null)) });
    const res = route(fx.board, fx.layout);
    expect(res).toMatchObject({ routed: 1, failed: [], timedOut: false });
    const { tracks, vias } = added(fx.layout, res.layout);
    expect(vias).toEqual([]);
    expect(tracks).toEqual([{ net: "A", layer: "top", width: 0.25, points: [[5.8, 5], [14.2, 5]] }]);
    expect(checkRouted(fx, res.layout)).toEqual({ errors: [], unrouted: 0 });
  });

  it("detours around another net's through-hole pad, keeping clearance", () => {
    const fx = makeBoard({
      width: 30,
      height: 20,
      pads: [
        { ref: "J1", number: "1", net: "A", x: 5, y: 10 },
        { ref: "J2", number: "1", net: "A", x: 25, y: 10 },
        { ref: "J3", number: "1", net: "B", x: 15, y: 10, w: 4, drill: 2 },
      ],
    });
    const res = route(fx.board, fx.layout);
    expect(res.failed).toEqual([]);
    const { tracks, vias } = added(fx.layout, res.layout);
    expect(vias).toEqual([]);
    expect(tracks).toHaveLength(1);
    expect(tracks[0]!.points.length).toBeGreaterThan(2);
    // Every segment stays 0.2mm clear of the 4mm pad: center distance ≥ 2 + 0.125 + 0.2.
    for (const { a, b } of segments(tracks)) expect(pointSegmentDistance([15, 10], a, b)).toBeGreaterThanOrEqual(2.325 - 1e-6);
    expect(checkRouted(fx, res.layout)).toEqual({ errors: [], unrouted: 0 });
  });

  it("goes through vias where two nets must cross", () => {
    // A runs edge to edge across the board, so B can't go around it.
    const fx = makeBoard({
      width: 30,
      height: 20,
      pads: [
        { ref: "A1", number: "1", net: "A", x: 1.2, y: 10, w: 1.2 },
        { ref: "A2", number: "1", net: "A", x: 28.8, y: 10, w: 1.2 },
        { ref: "B1", number: "1", net: "B", x: 15, y: 3 },
        { ref: "B2", number: "1", net: "B", x: 15, y: 17 },
      ],
      rules: { edgeClearance: 0.3 },
    });
    const res = route(fx.board, fx.layout);
    expect(res.failed).toEqual([]);
    expect(res.routed).toBe(2);
    const { tracks, vias } = added(fx.layout, res.layout);
    expect(vias.length).toBeGreaterThanOrEqual(2);
    expect(tracks.some((t) => t.layer === "bottom")).toBe(true);
    expect(checkRouted(fx, res.layout)).toEqual({ errors: [], unrouted: 0 });
  });

  it("reaches surface-mount pads only on their own layer", () => {
    const fx = makeBoard({
      width: 20,
      height: 10,
      pads: [...chip("R1", 5, 5, "A", null), ...chip("R2", 15, 5, null, "A", 1.6, 0.9, "bottom")],
    });
    const res = route(fx.board, fx.layout);
    expect(res.failed).toEqual([]);
    const { tracks, vias } = added(fx.layout, res.layout);
    expect(vias).toHaveLength(1);
    expect(new Set(tracks.map((t) => t.layer))).toEqual(new Set(["top", "bottom"]));
    expect(checkRouted(fx, res.layout)).toEqual({ errors: [], unrouted: 0 });
  });

  it("leaves existing tracks and vias in place, locked or not, and counts their connections as made", () => {
    const existing: LayoutTrack[] = [
      { net: "C", layer: "top", width: 0.3, points: [[2, 12], [28, 12]], locked: true },
      { net: "A", layer: "top", width: 0.25, points: [[5, 5], [10, 5]] },
    ];
    const fx = makeBoard({
      width: 30,
      height: 20,
      pads: [
        { ref: "P1", number: "1", net: "A", x: 5, y: 5 },
        { ref: "P2", number: "1", net: "A", x: 10, y: 5 },
        { ref: "P3", number: "1", net: "A", x: 20, y: 5 },
        { ref: "Q1", number: "1", net: "B", x: 15, y: 18 },
        { ref: "Q2", number: "1", net: "B", x: 15, y: 2 },
        { ref: "C1", number: "1", net: "C", x: 2, y: 12, drill: 0.6 },
        { ref: "C2", number: "1", net: "C", x: 28, y: 12, drill: 0.6 },
      ],
      tracks: existing,
      vias: [{ net: "C", x: 26, y: 12 }],
    });
    const before = clone(fx.layout);
    const res = route(fx.board, fx.layout);
    expect(fx.layout).toEqual(before);
    // P1-P2 is already joined by the existing track: A needs one connection, B one.
    expect(res.routed).toBe(2);
    expect(res.failed).toEqual([]);
    expect(res.layout.tracks.slice(0, 2)).toEqual(existing);
    expect(res.layout.vias[0]).toEqual({ net: "C", x: 26, y: 12 });
    // B crosses the locked C track on the bottom.
    const { tracks } = added(fx.layout, res.layout);
    expect(tracks.filter((t) => t.net === "B").some((t) => t.layer === "bottom")).toBe(true);
    expect(checkRouted(fx, res.layout)).toEqual({ errors: [], unrouted: 0 });
  });

  it("does nothing when everything is connected", () => {
    const fx = makeBoard({
      width: 20,
      height: 10,
      pads: chip("R1", 5, 5, "A", null).concat(chip("R2", 15, 5, null, "A")),
      tracks: [{ net: "A", layer: "top", points: [[4.2, 5], [15.8, 5]] }],
    });
    const res = route(fx.board, fx.layout);
    expect(res).toMatchObject({ routed: 0, failed: [], timedOut: false });
    expect(res.layout).toEqual(fx.layout);
  });

  it("keeps tracks out of a top-only keepout and vias out of a keepout that bans them", () => {
    const fx = makeBoard({
      width: 30,
      height: 20,
      pads: [
        { ref: "J1", number: "1", net: "A", x: 4, y: 10, drill: 0.8, w: 1.6 },
        { ref: "J2", number: "1", net: "A", x: 26, y: 10, drill: 0.8, w: 1.6 },
        ...chip("R1", 15, 17, "B", null),
        ...chip("R2", 15, 3, null, "B"),
      ],
      keepouts: [
        { layer: "top", rect: { x: 8, y: 6, width: 14, height: 8 }, vias: false },
        { layer: "both", rect: { x: 13, y: 8, width: 4, height: 4 }, vias: true },
      ],
    });
    const res = route(fx.board, fx.layout);
    expect(res.failed).toEqual([]);
    const { tracks, vias } = added(fx.layout, res.layout);
    const top = fx.board.keepouts[0]!.polygon;
    const both = fx.board.keepouts[1]!.polygon;
    for (const { track, a, b } of segments(tracks)) {
      const s = makeShape([a, b], (track.width ?? 0.25) / 2);
      if (track.layer === "top") {
        expect(pointInPolygon(a, top) || pointInPolygon(b, top)).toBe(false);
        expect(shapePolygonEdgeDistance(s, top)).toBeGreaterThan(0);
      }
      expect(pointInPolygon(a, both) || pointInPolygon(b, both)).toBe(false);
    }
    for (const v of vias) expect(pointInPolygon([v.x, v.y], both)).toBe(false);
    // B's pads are on the top, above and below the top-only keepout: it crosses on the bottom.
    expect(vias.filter((v) => v.net === "B").length).toBeGreaterThanOrEqual(2);
    expect(checkRouted(fx, res.layout)).toEqual({ errors: [], unrouted: 0 });
  });

  it("keeps edge clearance, and reports the connection it can't make", () => {
    // A 6mm hole in the middle leaves a 2mm gap to each long edge.
    const pads = [
      { ref: "J1", number: "1", net: "A", x: 3, y: 5, drill: 0.8, w: 1.6 },
      { ref: "J2", number: "1", net: "A", x: 27, y: 5, drill: 0.8, w: 1.6 },
      { ref: "H1", number: "1", net: null, x: 15, y: 5, w: 6, npth: true },
    ];
    const fx = makeBoard({ width: 30, height: 10, pads, rules: { edgeClearance: 1 } });
    const res = route(fx.board, fx.layout);
    expect(res.failed).toEqual([]);
    const { tracks } = added(fx.layout, res.layout);
    for (const { track, a, b } of segments(tracks)) {
      expect(shapePolygonEdgeDistance(makeShape([a, b], track.width! / 2), fx.board.outline)).toBeGreaterThanOrEqual(1 - 1e-6);
    }
    expect(checkRouted(fx, res.layout)).toEqual({ errors: [], unrouted: 0 });

    // With 1.6mm edge clearance the gap is too narrow for a 0.25mm track.
    const tight = makeBoard({ width: 30, height: 10, pads, rules: { edgeClearance: 1.6 } });
    const res2 = route(tight.board, tight.layout);
    expect(res2.routed).toBe(0);
    expect(res2.failed).toEqual([{ net: "A", from: "J1.1", to: "J2.1" }]);
    expect(res2.layout.tracks).toEqual([]);
  });

  // The budget is generous for CI's small runners (about 2s on a laptop): the point is that the
  // router stops trying the impossible connections on its own, not by running out of time.
  it("gives up on connections fixed copper makes impossible, well before its time runs out", { timeout: 90_000 }, () => {
    // A keepout wall that bans tracks and vias splits the board: N0…N9 cross it, M0…M9 don't.
    const pads = [];
    for (let i = 0; i < 10; i++) pads.push(...chip(`L${i}`, 10, 5 + i * 7, `N${i}`, null), ...chip(`R${i}`, 90, 5 + i * 7, null, `N${i}`));
    for (let i = 0; i < 10; i++) pads.push(...chip(`A${i}`, 20, 5 + i * 7, `M${i}`, null), ...chip(`B${i}`, 30, 8 + i * 7, null, `M${i}`));
    const fx = makeBoard({ width: 100, height: 75, pads, keepouts: [{ layer: "both", rect: { x: 49, y: -1, width: 2, height: 80 }, vias: true }] });
    const res = route(fx.board, fx.layout, { timeoutMs: 60_000 });
    expect(res.timedOut).toBe(false);
    expect(res.routed).toBe(10);
    expect(res.failed.map((f) => f.net).sort()).toEqual(["N0", "N1", "N2", "N3", "N4", "N5", "N6", "N7", "N8", "N9"]);
    expect(res.failed[0]).toEqual({ net: "N0", from: "L0.1", to: "R0.2" });
    const { errors, unrouted } = checkRouted(fx, res.layout);
    expect(errors.filter((e) => e.id !== "drc.unrouted")).toEqual([]);
    expect(unrouted).toBe(10);
  });

  it("routes only the nets asked for", () => {
    const fx = makeBoard({
      width: 20,
      height: 20,
      pads: [...chip("R1", 5, 5, "A", "B"), ...chip("R2", 15, 5, "A", "B"), ...chip("R3", 5, 15, "C", null), ...chip("R4", 15, 15, "C", null)],
    });
    const res = route(fx.board, fx.layout, { nets: ["C"] });
    expect(res).toMatchObject({ routed: 1, failed: [] });
    expect(new Set(added(fx.layout, res.layout).tracks.map((t) => t.net))).toEqual(new Set(["C"]));
    expect(checkRouted(fx, res.layout).unrouted).toBe(2);
  });

  it("uses the net's own width", () => {
    const fx = makeBoard({
      width: 20,
      height: 10,
      pads: chip("R1", 5, 5, "PWR", null).concat(chip("R2", 15, 5, null, "PWR")),
      rules: { netWidths: { PWR: 0.6 } },
    });
    const res = route(fx.board, fx.layout);
    expect(added(fx.layout, res.layout).tracks.map((t) => t.width)).toEqual([0.6]);
  });

  it("stops at the timeout and reports what it didn't route", () => {
    const pads = [];
    for (let i = 0; i < 6; i++) pads.push(...chip(`R${i}`, 4 + i * 3, 4, `N${i}`, null), ...chip(`Q${i}`, 4 + i * 3, 16, `N${i}`, null));
    const fx = makeBoard({ width: 24, height: 20, pads });
    const res = route(fx.board, fx.layout, { timeoutMs: 0 });
    expect(res.timedOut).toBe(true);
    expect(res.routed).toBe(0);
    expect(res.failed).toHaveLength(6);
    expect(res.failed[0]).toEqual({ net: "N0", from: "R0.1", to: "Q0.1" });
    expect(res.layout.tracks).toEqual([]);
  });

  it("reports progress and gives the same result every time", () => {
    const pads = [];
    for (let i = 0; i < 6; i++) pads.push(...chip(`R${i}`, 4 + i * 3, 4, `N${i}`, `M${i}`), ...chip(`Q${i}`, 4 + (5 - i) * 3, 16, `N${i}`, `M${i}`));
    const fx = makeBoard({ width: 24, height: 20, pads });
    const calls: [number, number][] = [];
    const a = route(fx.board, fx.layout, { onProgress: (done, total) => calls.push([done, total]) });
    const b = route(fx.board, fx.layout);
    expect(a.failed).toEqual([]);
    expect(a.routed).toBe(12);
    expect(calls.length).toBeGreaterThan(0);
    expect(calls[calls.length - 1]).toEqual([12, 12]);
    for (let i = 1; i < calls.length; i++) expect(calls[i]![0]).toBeGreaterThan(calls[i - 1]![0]);
    expect(b.layout).toEqual(a.layout);
    expect(checkRouted(fx, a.layout)).toEqual({ errors: [], unrouted: 0 });
  });

  it("writes octilinear tracks on the 0.01mm lattice, apart from pad centers", () => {
    const pads = [];
    for (let i = 0; i < 5; i++) pads.push(...chip(`R${i}`, 4 + i * 4, 4, `N${i}`, null), ...chip(`Q${i}`, 4 + (4 - i) * 4, 16, `N${i}`, null));
    const fx = makeBoard({ width: 24, height: 20, pads });
    const res = route(fx.board, fx.layout);
    expect(res.failed).toEqual([]);
    const centers = fx.board.pads.map((p) => [p.x, p.y] as Point);
    const isCenter = (p: Point) => centers.some((c) => dist(c, p) < 1e-9);
    for (const t of added(fx.layout, res.layout).tracks) {
      for (const p of t.points) if (!isCenter(p)) for (const v of p) expect(Math.abs(v * 100 - Math.round(v * 100))).toBeLessThan(1e-6);
      for (let i = 0; i + 1 < t.points.length; i++) expect(octilinear(t.points[i]!, t.points[i + 1]!)).toBe(true);
    }
    expect(checkRouted(fx, res.layout)).toEqual({ errors: [], unrouted: 0 });
  });
});
