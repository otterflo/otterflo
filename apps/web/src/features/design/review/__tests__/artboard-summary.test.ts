import { describe, expect, it } from "vitest";
import { artboardSummary, canvasOrder } from "../artboard-summary";

describe("artboardSummary", () => {
  it("reads the root's size, place and background", () => {
    const html = `<div data-artboard data-oid="k3f9x2ab" data-name="Instagram post" data-preset="instagram-post" data-x="0" data-y="40" style="width: 1080px; height: 1080px; background: #4338CA;">
  <h1 data-oid="d4e5f6">Hi</h1>
</div>`;
    expect(artboardSummary(html)).toEqual({ name: "Instagram post", width: 1080, height: 1080, x: 0, y: 40, background: "#4338CA" });
  });

  it("leaves brand variables and gradients to the thumbnail's own color", () => {
    expect(artboardSummary('<div data-artboard data-oid="a" style="width: 600px; height: 200px; background: var(--brand-primary);"></div>')?.background).toBeNull();
    expect(artboardSummary('<div data-artboard data-oid="a" style="width: 600px; height: 200px; background-color: rgb(255, 255, 255);"></div>')?.background).toBe(
      "rgb(255, 255, 255)",
    );
  });

  it("draws an auto height square", () => {
    expect(artboardSummary('<div data-artboard data-oid="a" style="width: 1275px; height: auto;"></div>')).toMatchObject({ width: 1275, height: 1275 });
  });

  it("answers null without a root or a size", () => {
    expect(artboardSummary("<p>no root</p>")).toBeNull();
    expect(artboardSummary('<div data-artboard data-oid="a" style="width: 50%;"></div>')).toBeNull();
  });
});

describe("canvasOrder", () => {
  it("reads top to bottom, then left to right", () => {
    expect(canvasOrder([{ x: 900, y: 0 }, { x: 0, y: 1200 }, { x: 0, y: 0 }])).toEqual([{ x: 0, y: 0 }, { x: 900, y: 0 }, { x: 0, y: 1200 }]);
  });
});
