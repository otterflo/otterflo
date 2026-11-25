import { applyOps, parseArtboard } from "@otterflo/design";
import { describe, expect, it } from "vitest";
import { shadowContent, withAssetUrls } from "../artboard-html";
import { DEFAULT_SHAPE, drawnRect, fittedImage, frameHtml, imageHtml, insertOps, textHtml } from "../insert";

describe("what the tools make", () => {
  it("places a drawn frame, or the default size for a click", () => {
    expect(drawnRect({ x: 10.4, y: 20.6, width: 200.2, height: 80 })).toEqual({ x: 10, y: 21, width: 200, height: 80 });
    expect(drawnRect({ x: 10, y: 20, width: 1, height: 2 })).toEqual({ x: 10, y: 20, width: DEFAULT_SHAPE, height: DEFAULT_SHAPE });
  });

  it("positions a new layer in the frame it was drawn on", () => {
    expect(insertOps("art", "<div></div>", { root: true, parentPositioned: false })).toEqual([{ op: "insert", parent: "art", html: "<div></div>" }]);
    expect(insertOps("copy", "<div></div>", { root: false, parentPositioned: false })[0]).toEqual({ op: "styles", oid: "copy", styles: { position: "relative" } });
    expect(insertOps("copy", "<div></div>", { root: false, parentPositioned: true })).toHaveLength(1);
  });

  it("makes layers that survive the sanitizer whole", () => {
    const id = "k3f9x2ab";
    const base = `<div data-artboard data-oid="${id}" style="width: 1080px; height: 1080px;"></div>`;
    for (const html of [
      frameHtml("frame", { x: 10, y: 20, width: 300, height: 200 }),
      frameHtml("rectangle", { x: 0, y: 0, width: 50, height: 50 }),
      textHtml({ x: 40, y: 60 }),
      imageHtml("../assets/fern leaf.png", { x: 0, y: 0 }, { width: 400, height: 300 }, `Fern "leaf"`),
    ]) {
      const result = applyOps(base, [{ op: "insert", parent: id, html }], { id });
      expect(result.removed).toEqual([]);
      expect(result.created).toHaveLength(1);
    }
    const text = parseArtboard(applyOps(base, [{ op: "insert", parent: id, html: textHtml({ x: 40, y: 60 }) }], { id }).html, { id });
    const made = text.root.children[0];
    expect(made?.type === "element" && made.kind).toBe("text");
    expect(made?.type === "element" && made.styles.color).toBe("var(--brand-text, #000000)");
  });

  it("fits a big image into half the artboard", () => {
    expect(fittedImage({ width: 200, height: 100 }, 1080)).toEqual({ width: 200, height: 100 });
    expect(fittedImage({ width: 2160, height: 1080 }, 1080)).toEqual({ width: 540, height: 270 });
  });
});

describe("what the shadow root draws", () => {
  it("swaps assets for their blob: URLs, in src and url()", () => {
    const urls: Record<string, string> = { "logo.svg": "blob:a", "fern leaf.png": "blob:b" };
    const html = `<img src="../assets/logo.svg"><div style="background: url(&quot;../assets/fern%20leaf.png&quot;);"></div><img src="../assets/missing.png">`;
    expect(withAssetUrls(html, (name) => urls[name])).toBe(
      `<img src="blob:a"><div style="background: url(&quot;blob:b&quot;);"></div><img src="../assets/missing.png">`,
    );
  });

  it("puts the app's styles before the artboard", () => {
    const content = shadowContent("<div data-artboard></div>", ":host { --brand-primary: #4338CA; }");
    expect(content.startsWith("<style>")).toBe(true);
    expect(content).toContain("--brand-primary");
    expect(content.endsWith("<div data-artboard></div>")).toBe(true);
  });
});
