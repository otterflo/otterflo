import { describe, expect, it } from "vitest";
import { templateSizes, thumbnailLayout } from "../thumbnails";

const PRESETS = [
  { id: "instagram-post", width: 1080, height: 1080 },
  { id: "linkedin-post", width: 1200, height: 627 },
  { id: "story", width: 1080, height: 1920 },
  { id: "letter", width: 1275, height: 1650 },
  { id: "slide-title", width: 1920, height: 1080 },
  { id: "slide-content", width: 1920, height: 1080 },
  { id: "banner", width: 728, height: 90 },
  { id: "square", width: 300, height: 250 },
  { id: "skyscraper", width: 160, height: 600 },
  { id: "email-header-light", width: 600, height: 200 },
  { id: "email-header-dark", width: 600, height: 200 },
];

const BOX = { width: 161, height: 72 };

const inside = (rect: { x: number; y: number; width: number; height: number }) =>
  rect.x >= -1 && rect.y >= -1 && rect.x + rect.width <= BOX.width + 1 && rect.y + rect.height <= BOX.height + 1;

const overlaps = (a: { x: number; y: number; width: number; height: number }, b: typeof a) =>
  a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height;

describe("thumbnail layout", () => {
  it("reads sizes from preset ids and skips unknown ones", () => {
    expect(templateSizes(["instagram-post", "nope", "story"], PRESETS)).toEqual([
      { width: 1080, height: 1080 },
      { width: 1080, height: 1920 },
    ]);
  });

  it("draws social posts in a row, one scale, bottom-aligned", () => {
    const layout = thumbnailLayout(templateSizes(["instagram-post", "linkedin-post", "story"], PRESETS), BOX);
    expect(layout.kind).toBe("row");
    const [post, linkedin, story] = layout.rects;
    // The story is the tallest and fills the height; the square post stays square.
    expect(story!.height).toBe(72);
    expect(post!.width).toBe(post!.height);
    expect(story!.height / story!.width).toBeCloseTo(1920 / 1080, 1);
    // Bottom-aligned.
    expect(post!.y + post!.height).toBe(story!.y + story!.height);
    expect(linkedin!.y + linkedin!.height).toBe(story!.y + story!.height);
    // In order, left to right, gaps between.
    expect(post!.x).toBeLessThan(linkedin!.x);
    expect(linkedin!.x).toBeLessThan(story!.x);
    for (const rect of layout.rects) expect(inside(rect)).toBe(true);
  });

  it("stacks two wide email headers in a column", () => {
    const layout = thumbnailLayout(templateSizes(["email-header-light", "email-header-dark"], PRESETS), BOX);
    expect(layout.kind).toBe("column");
    const [light, dark] = layout.rects;
    expect(light!.x).toBe(dark!.x);
    expect(light!.y).toBeLessThan(dark!.y);
    expect(overlaps(light!, dark!)).toBe(false);
  });

  it("fits one artboard to the box, centered", () => {
    const layout = thumbnailLayout(templateSizes(["letter"], PRESETS), BOX);
    const [letter] = layout.rects;
    expect(letter!.height).toBe(72);
    expect(Math.abs(letter!.width - (1275 * 72) / 1650)).toBeLessThanOrEqual(1);
    expect(Math.abs(letter!.x - (161 - letter!.width) / 2)).toBeLessThanOrEqual(1);
  });

  it("keeps every box of an ad set apart and inside", () => {
    const layout = thumbnailLayout(templateSizes(["banner", "square", "skyscraper"], PRESETS), BOX);
    expect(layout.rects).toHaveLength(3);
    for (const rect of layout.rects) {
      expect(inside(rect)).toBe(true);
      expect(rect.width).toBeGreaterThanOrEqual(2);
      expect(rect.height).toBeGreaterThanOrEqual(2);
    }
    const [banner, square, skyscraper] = layout.rects;
    expect(overlaps(banner!, square!)).toBe(false);
    expect(overlaps(square!, skyscraper!)).toBe(false);
    expect(overlaps(banner!, skyscraper!)).toBe(false);
    // The skyscraper is the tallest.
    expect(skyscraper!.height).toBe(72);
  });

  it("draws nothing for a template with no sizes", () => {
    expect(thumbnailLayout([], BOX)).toEqual({ kind: "row", scale: 0, rects: [] });
  });
});
