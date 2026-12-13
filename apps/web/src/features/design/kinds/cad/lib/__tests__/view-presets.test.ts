import { describe, expect, it } from "vitest";
import { dot, length, type Vec3 } from "../geometry";
import { fitView, presetDirection, presetOf, screenAxes, VIEW_PRESETS, type ViewPreset } from "../view-presets";

const close = (a: Vec3, b: Vec3, digits = 3) => {
  for (let i = 0; i < 3; i++) expect(a[i]).toBeCloseTo(b[i]!, digits);
};

describe("view presets", () => {
  it("offers the six views in the select's order", () => {
    expect(VIEW_PRESETS.map((preset) => preset.label)).toEqual(["Isometric", "Front", "Top", "Right", "Back", "Bottom"]);
  });

  it("looks from the front along +Y with Z up the screen and X to the right", () => {
    close(presetDirection("front"), [0, -1, 0]);
    const { right, up } = screenAxes(presetDirection("front"));
    close(right, [1, 0, 0]);
    close(up, [0, 0, 1]);
  });

  it("looks down from the top with +Y up the screen, and up from the bottom with -Y up", () => {
    const top = screenAxes(presetDirection("top"));
    // Within the hair Top and Bottom tilt toward the front.
    close(top.right, [1, 0, 0], 2);
    close(top.up, [0, 1, 0], 2);
    const bottom = screenAxes(presetDirection("bottom"));
    close(bottom.right, [1, 0, 0], 2);
    close(bottom.up, [0, -1, 0], 2);
  });

  it("sees the front, the right and the top in the isometric view", () => {
    const direction = presetDirection("isometric");
    expect(direction[0]).toBeGreaterThan(0);
    expect(direction[1]).toBeLessThan(0);
    expect(direction[2]).toBeGreaterThan(0);
    expect(length(direction)).toBeCloseTo(1);
    // Z stays up the screen, tilted toward the viewer.
    expect(screenAxes(direction).up[2]).toBeGreaterThan(0);
  });

  it("knows a preset again from its direction, and an orbited view as none", () => {
    for (const preset of ["isometric", "front", "top", "right", "back", "bottom", "left"] as ViewPreset[]) {
      expect(presetOf(presetDirection(preset))).toBe(preset);
    }
    expect(presetOf([1, -0.8, 0.5])).toBeNull();
  });

  it("fits a box: zoom from the tighter side, centered on the box", () => {
    const box = { min: [-50, -10, 0] as Vec3, max: [50, 10, 20] as Vec3 };
    // From the front the box is 100 wide and 20 tall on a 600 × 400 view with 50px padding.
    const fit = fitView(box, presetDirection("front"), 600, 400, 50);
    expect(fit.zoom).toBeCloseTo(500 / 100);
    close(fit.center, [0, 0, 10]);
    // From the right it's 20 wide and 20 tall: the height (300px) limits it.
    const side = fitView(box, presetDirection("right"), 600, 400, 50);
    expect(side.zoom).toBeCloseTo(300 / 20);
  });

  it("keeps the screen axes at right angles to the view", () => {
    for (const preset of VIEW_PRESETS) {
      const direction = presetDirection(preset.id);
      const { right, up } = screenAxes(direction);
      expect(dot(right, up)).toBeCloseTo(0);
      expect(dot(right, direction)).toBeCloseTo(0);
      expect(dot(up, direction)).toBeCloseTo(0);
    }
  });
});
