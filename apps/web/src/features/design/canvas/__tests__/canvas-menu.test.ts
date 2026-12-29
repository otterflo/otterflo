import { describe, expect, it } from "vitest";
import { canvasActions } from "../canvas-menu";

describe("what a right click on the canvas offers", () => {
  it("is what can be done with what is under the pointer", () => {
    expect(canvasActions("layers", true)).toEqual([["ask", "by-hand", "comment"], ["duplicate", "copy-html"], ["delete"]]);
    expect(canvasActions("artboard", true)).toEqual([["ask", "by-hand", "comment"], ["rename", "duplicate", "copy-html", "export"], ["delete"]]);
    expect(canvasActions("ground", true)).toEqual([["by-hand", "new-artboard", "zoom-fit"]]);
  });

  it("changes nothing for someone who can only read", () => {
    expect(canvasActions("layers", false)).toEqual([["ask", "by-hand", "comment"], ["copy-html"]]);
    expect(canvasActions("artboard", false)).toEqual([["ask", "by-hand", "comment"], ["copy-html", "export"]]);
    expect(canvasActions("ground", false)).toEqual([["by-hand", "zoom-fit"]]);
    expect(canvasActions("small", false)).toEqual([["ask"], ["export"]]);
  });

  it("has what an artboard has in the strip, and more", () => {
    const onCanvas = canvasActions("artboard", true).flat();
    expect(canvasActions("small", true).flat().filter((action) => !onCanvas.includes(action))).toEqual([]);
  });
});
