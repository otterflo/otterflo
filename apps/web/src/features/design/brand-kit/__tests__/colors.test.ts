import { describe, expect, it } from "vitest";
import { colorName, colorsIn, normalizeColor, parseColorsMd, tokenId, tokensFromColors, tokensJson } from "../colors";

describe("brand colors", () => {
  it("reads CSS colors as #RRGGBB", () => {
    expect(normalizeColor("#4338ca")).toBe("#4338CA");
    expect(normalizeColor("#fff")).toBe("#FFFFFF");
    expect(normalizeColor("#4338CA80")).toBe("#4338CA");
    expect(normalizeColor("rgb(67, 56, 202)")).toBe("#4338CA");
    expect(normalizeColor("rgba(67 56 202 / 50%)")).toBe("#4338CA");
    expect(normalizeColor("hsl(0, 0%, 100%)")).toBe("#FFFFFF");
    expect(normalizeColor("white")).toBe("#FFFFFF");
    expect(normalizeColor("var(--brand-primary)")).toBeNull();
    expect(normalizeColor("#12345")).toBeNull();
  });

  it("finds colors inside a value", () => {
    expect(colorsIn("1px solid #6366F1")).toEqual(["#6366F1"]);
    expect(colorsIn("linear-gradient(#fff, rgb(0, 0, 0))")).toEqual(["#fff", "rgb(0, 0, 0)"]);
  });

  it("names colors by hue and shade", () => {
    expect(colorName("#4338CA")).toMatch(/^Indigo \d+$/);
    expect(colorName("#34D399")).toMatch(/^Green \d+$/);
    expect(colorName("#FFFFFF")).toBe("White");
    expect(colorName("#000000")).toBe("Black");
    expect(colorName("#808080")).toMatch(/^Gray \d+$/);
    expect(tokenId("Indigo 500")).toBe("indigo-500");
    expect(tokenId("Café Noir!")).toBe("cafe-noir");
  });

  it("reads onboarding's colors.md", () => {
    expect(parseColorsMd("# Fernway colors\n\n- #4338CA (accent)\n- #34d399\n- #4338ca\n")).toEqual({
      name: "Fernway",
      colors: ["#4338CA", "#34D399"],
    });
    expect(parseColorsMd("# Fernway colors\n\n_No colors yet._\n").colors).toEqual([]);
  });

  it("makes tokens.json with the first color as primary", () => {
    const kit = tokensFromColors("# Fernway colors\n\n- #4338CA (accent)\n- #34D399\n- #14142B\n- #FFFFFF\n", {
      name: "Workspace",
      logos: ["logo.png"],
    });
    expect(kit.format).toBe(1);
    expect(kit.name).toBe("Fernway");
    expect(kit.logos).toEqual(["logo.png"]);
    expect(kit.fonts).toEqual([]);
    expect(kit.radii).toEqual([]);
    const roles = Object.fromEntries(kit.colors.filter((color) => color.role).map((color) => [color.role, color.value]));
    expect(roles).toEqual({ primary: "#4338CA", accent: "#34D399", text: "#14142B", background: "#FFFFFF" });
    // Ids are unique and valid.
    const ids = kit.colors.map((color) => color.id);
    expect(new Set(ids).size).toBe(ids.length);
    for (const id of ids) expect(id).toMatch(/^[a-z0-9-]{1,40}$/);
  });

  it("adds Ink and White when the colors have no text or background", () => {
    const kit = tokensFromColors("- #4338CA\n", { name: "Fernway" });
    expect(kit.name).toBe("Fernway");
    expect(kit.colors.map((color) => [color.name, color.role])).toEqual([
      [expect.stringMatching(/^Indigo/), "primary"],
      ["Ink", "text"],
      ["White", "background"],
    ]);
  });

  it("writes two-space JSON with a final newline", () => {
    const text = tokensJson(tokensFromColors("- #4338CA\n", { name: "Fernway" }));
    expect(text.endsWith("}\n")).toBe(true);
    expect(text).toContain('\n  "name": "Fernway"');
  });
});
