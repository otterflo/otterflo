import { describe, expect, it } from "vitest";
import { artboardSize, withAssetUrls } from "../artboard-html";
import { fitScale, presentKey, startIndex, stepIndex } from "../navigation";

describe("presenting", () => {
  it("steps with arrows, space and page keys; Esc leaves", () => {
    expect(presentKey("ArrowRight")).toBe("next");
    expect(presentKey("ArrowDown")).toBe("next");
    expect(presentKey(" ")).toBe("next");
    expect(presentKey(" ", true)).toBe("previous");
    expect(presentKey("ArrowLeft")).toBe("previous");
    expect(presentKey("PageUp")).toBe("previous");
    expect(presentKey("Home")).toBe("first");
    expect(presentKey("End")).toBe("last");
    expect(presentKey("Escape")).toBe("close");
    expect(presentKey("a")).toBeNull();
  });

  it("stops at the first and the last artboard", () => {
    expect(stepIndex(0, 3, "previous")).toBe(0);
    expect(stepIndex(0, 3, "next")).toBe(1);
    expect(stepIndex(2, 3, "next")).toBe(2);
    expect(stepIndex(1, 3, "last")).toBe(2);
    expect(stepIndex(2, 3, "first")).toBe(0);
    expect(stepIndex(0, 0, "next")).toBe(0);
  });

  it("starts at the selected artboard", () => {
    expect(startIndex(["a", "b", "c"], "b")).toBe(1);
    expect(startIndex(["a", "b", "c"], "gone")).toBe(0);
    expect(startIndex(["a", "b", "c"], null)).toBe(0);
  });

  it("fits an artboard to the screen", () => {
    expect(fitScale({ width: 1080, height: 1920 }, { width: 1440, height: 900 }, 0)).toBeCloseTo(900 / 1920);
    expect(fitScale({ width: 1920, height: 1080 }, { width: 1440, height: 900 }, 20)).toBeCloseTo(1400 / 1920);
    expect(fitScale({ width: 0, height: 0 }, { width: 1440, height: 900 })).toBe(1);
  });

  it("reads an artboard's size, measuring one that hugs its content", () => {
    expect(artboardSize({ width: 1080, height: 1080 })).toEqual({ width: 1080, height: 1080 });
    expect(artboardSize({ width: 600, height: null }, { width: 600, height: 740 })).toEqual({ width: 600, height: 740 });
  });
});

describe("assets in presented artboards", () => {
  const urls: Record<string, string> = { "logo.svg": "blob:http://app/1", "fern photo.png": "blob:http://app/2" };
  const assetUrl = (name: string) => urls[name];

  it("points images and backgrounds at loaded blob URLs", () => {
    const html =
      '<div data-artboard data-oid="k3f9x2ab"><img data-oid="a1b2c3" src="../assets/logo.svg" alt="Fernway"><div data-oid="d4e5f6" style="background-image: url(&quot;../assets/fern photo.png&quot;);"></div><div data-oid="g7h8i9" style="background: url(../assets/fern photo.png)"></div></div>';
    const out = withAssetUrls(html, assetUrl);
    expect(out).toContain('src="blob:http://app/1"');
    expect(out).toContain("background-image: url(blob:http://app/2);");
    expect(out).toContain('style="background: url(blob:http://app/2)"');
    expect(out).not.toContain("../assets/");
  });

  it("draws nothing for an asset that hasn't loaded", () => {
    expect(withAssetUrls('<img src="../assets/missing.png">', assetUrl)).toBe('<img src="">');
    expect(withAssetUrls('<div style="background: url(../assets/missing.png)"></div>', assetUrl)).toBe('<div style="background: none"></div>');
  });
});
