import { describe, expect, it } from "vitest";
import { arrowDelta, moveOps, nudgeFlowOps, pxOf, reorderIndex, reorderOps, resizedBox, resizeOps, type DragSubject } from "../drag-ops";

const artboard: DragSubject = { oid: "k3f9x2ab", artboard: true, absolute: false, box: { x: 0, y: 0, width: 1080, height: 1080 }, styles: {} };
const absolute: DragSubject = {
  oid: "a1b2c3",
  artboard: false,
  absolute: true,
  box: { x: 80, y: 755, width: 280, height: 90 },
  styles: { position: "absolute", left: "80px", top: "755px" },
};
const pinned: DragSubject = {
  oid: "d4e5f6",
  artboard: false,
  absolute: true,
  box: { x: 686, y: 636, width: 64, height: 64 },
  styles: { position: "absolute", right: "330px", bottom: "380px", width: "64px" },
};
const flow: DragSubject = { oid: "g7h8i9", artboard: false, absolute: false, box: { x: 88, y: 400, width: 660, height: 312 }, styles: {} };

describe("dragging to move", () => {
  it("moves an artboard by data-x and data-y", () => {
    expect(moveOps(artboard, { x: 120.4, y: -40.6 })).toEqual([{ op: "attrs", oid: "k3f9x2ab", attrs: { x: 120, y: -41 } }]);
  });

  it("moves an absolute layer by left and top", () => {
    expect(moveOps(absolute, { x: 10, y: -5 })).toEqual([{ op: "styles", oid: "a1b2c3", styles: { left: "90px", top: "750px" } }]);
  });

  it("keeps a layer pinned by right and bottom pinned by them", () => {
    expect(moveOps(pinned, { x: -20, y: 10 })).toEqual([{ op: "styles", oid: "d4e5f6", styles: { right: "350px", bottom: "370px" } }]);
  });

  it("only writes the sides that moved", () => {
    expect(moveOps(absolute, { x: 0, y: 12 })).toEqual([{ op: "styles", oid: "a1b2c3", styles: { top: "767px" } }]);
  });

  it("does nothing for no movement, or for a layer in the flow", () => {
    expect(moveOps(absolute, { x: 0.2, y: -0.3 })).toEqual([]);
    expect(moveOps(flow, { x: 40, y: 40 })).toEqual([]);
  });

  it("reads px lengths", () => {
    expect(pxOf("80px")).toBe(80);
    expect(pxOf(" -12.5px ")).toBe(-12.5);
    expect(pxOf("0")).toBe(0);
    expect(pxOf("auto")).toBeNull();
    expect(pxOf("50%")).toBeNull();
    expect(pxOf(undefined)).toBeNull();
  });
});

describe("resizing with the handles", () => {
  const box = { x: 100, y: 100, width: 200, height: 100 };

  it("grows from the far edges, and moves the near ones", () => {
    expect(resizedBox(box, "se", { x: 20, y: 10 })).toEqual({ x: 100, y: 100, width: 220, height: 110 });
    expect(resizedBox(box, "nw", { x: 20, y: 10 })).toEqual({ x: 120, y: 110, width: 180, height: 90 });
    expect(resizedBox(box, "e", { x: 30, y: 99 })).toEqual({ x: 100, y: 100, width: 230, height: 100 });
  });

  it("never goes below 1 px", () => {
    expect(resizedBox(box, "w", { x: 500, y: 0 })).toEqual({ x: 299, y: 100, width: 1, height: 100 });
  });

  it("keeps the proportions with Shift", () => {
    expect(resizedBox(box, "se", { x: 100, y: 0 }, true)).toEqual({ x: 100, y: 100, width: 300, height: 150 });
    expect(resizedBox(box, "s", { x: 0, y: 50 }, true)).toEqual({ x: 50, y: 100, width: 300, height: 150 });
  });

  it("sets an artboard's width and height, and its place from the left or top", () => {
    expect(resizeOps(artboard, "se", { x: 20, y: 0 }).ops).toEqual([{ op: "styles", oid: "k3f9x2ab", styles: { width: "1100px" } }]);
    expect(resizeOps(artboard, "nw", { x: 20, y: 20 }).ops).toEqual([
      { op: "styles", oid: "k3f9x2ab", styles: { width: "1060px", height: "1060px" } },
      { op: "attrs", oid: "k3f9x2ab", attrs: { x: 20, y: 20 } },
    ]);
  });

  it("moves an absolute layer's left and top when those edges move", () => {
    expect(resizeOps(absolute, "nw", { x: 10, y: 5 }).ops).toEqual([
      { op: "styles", oid: "a1b2c3", styles: { width: "270px", height: "85px", left: "90px", top: "760px" } },
    ]);
  });

  it("moves a pinned layer's right and bottom when those edges move", () => {
    expect(resizeOps(pinned, "se", { x: 16, y: 16 }).ops).toEqual([
      { op: "styles", oid: "d4e5f6", styles: { width: "80px", height: "80px", right: "314px", bottom: "364px" } },
    ]);
  });

  it("changes only the size of a layer in the flow, leaving the other side hugging", () => {
    expect(resizeOps(flow, "e", { x: 40, y: 0 }).ops).toEqual([{ op: "styles", oid: "g7h8i9", styles: { width: "700px" } }]);
    expect(resizeOps(flow, "e", { x: 0, y: 0 }).ops).toEqual([]);
  });
});

describe("reordering in the flow", () => {
  const siblings = [
    { oid: "eyebrow", box: { x: 0, y: 0, width: 600, height: 30 } },
    { oid: "headline", box: { x: 0, y: 60, width: 600, height: 300 } },
    { oid: "cta", box: { x: 0, y: 400, width: 200, height: 80 } },
  ];

  it("finds the place among the siblings from the pointer, along the axis", () => {
    expect(reorderIndex(siblings, "cta", { x: 0, y: 5 }, "y")).toBe(0);
    expect(reorderIndex(siblings, "cta", { x: 0, y: 100 }, "y")).toBe(1);
    expect(reorderIndex(siblings, "eyebrow", { x: 0, y: 1000 }, "y")).toBe(2);
    expect(reorderIndex(siblings, "eyebrow", { x: 999, y: 0 }, "x")).toBe(2);
  });

  it("moves only when the place changes", () => {
    const oids = siblings.map((sibling) => sibling.oid);
    expect(reorderOps(oids, "cta", "copy", 0)).toEqual([{ op: "move", oids: ["cta"], parent: "copy", index: 0 }]);
    expect(reorderOps(oids, "cta", "copy", 2)).toEqual([]);
  });

  it("nudges a layer in the flow one place with the arrows", () => {
    const oids = ["a", "b", "c"];
    expect(nudgeFlowOps(oids, "b", "p", "ArrowUp")).toEqual([{ op: "move", oids: ["b"], parent: "p", index: 0 }]);
    expect(nudgeFlowOps(oids, "b", "p", "ArrowRight")).toEqual([{ op: "move", oids: ["b"], parent: "p", index: 2 }]);
    expect(nudgeFlowOps(oids, "a", "p", "ArrowLeft")).toEqual([]);
    expect(nudgeFlowOps(oids, "c", "p", "ArrowDown")).toEqual([]);
  });

  it("nudges by 1 px, or 10 with Shift", () => {
    expect(arrowDelta("ArrowLeft", false)).toEqual({ x: -1, y: 0 });
    expect(arrowDelta("ArrowDown", true)).toEqual({ x: 0, y: 10 });
  });
});
