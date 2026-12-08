import { describe, expect, it } from "vitest";
import { keepsAsIs, MAX_UPLOAD_BYTES, squareCrop, uploadProblem } from "../crop";

describe("uploadProblem", () => {
  it("takes PNG, JPG and GIF up to 5 MB", () => {
    expect(uploadProblem({ type: "image/png", size: 10 })).toBeNull();
    expect(uploadProblem({ type: "image/jpeg", size: MAX_UPLOAD_BYTES })).toBeNull();
    expect(uploadProblem({ type: "image/gif", size: 1 })).toBeNull();
  });

  it("refuses SVG and other types, and larger files, in plain words", () => {
    expect(uploadProblem({ type: "image/svg+xml", size: 10 })).toBe("Pick a PNG, JPG or GIF image.");
    expect(uploadProblem({ type: "image/webp", size: 10 })).toBe("Pick a PNG, JPG or GIF image.");
    expect(uploadProblem({ type: "image/png", size: MAX_UPLOAD_BYTES + 1 })).toBe("That image is larger than 5 MB. Pick a smaller one.");
  });
});

describe("squareCrop", () => {
  it("cuts the centered square and draws it at most 256 px", () => {
    expect(squareCrop(1000, 600)).toEqual({ sx: 200, sy: 0, side: 600, out: 256 });
    expect(squareCrop(300, 801)).toEqual({ sx: 0, sy: 250, side: 300, out: 256 });
    expect(squareCrop(120, 80)).toEqual({ sx: 20, sy: 0, side: 80, out: 80 });
  });
});

describe("keepsAsIs", () => {
  it("sends a square GIF unchanged so it keeps moving", () => {
    expect(keepsAsIs("image/gif", 64, 64)).toBe(true);
    expect(keepsAsIs("image/gif", 64, 32)).toBe(false);
    expect(keepsAsIs("image/png", 64, 64)).toBe(false);
  });
});
