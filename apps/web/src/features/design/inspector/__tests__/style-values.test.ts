import type { BrandKit } from "@otterflo/design";
import { describe, expect, it } from "vitest";
import {
  boxShorthand,
  boxSides,
  brandVariable,
  colorAlpha,
  colorLabel,
  colorVar,
  firstFamily,
  fontLabel,
  fontVar,
  normalizeHex,
  paddingOf,
  paddingStyles,
  pxNumber,
  sizeMode,
  sizeValue,
  varFallback,
  weightName,
} from "../style-values";

const kit: BrandKit = {
  format: 1,
  name: "Acme",
  colors: [
    { id: "indigo-600", name: "Indigo 600", value: "#4338CA", role: "primary" },
    { id: "green-300", name: "Green 300", value: "#6EE7B7" },
    { id: "ink-900", name: "Ink 900", value: "#14142B", role: "text" },
  ],
  fonts: [
    { id: "display", name: "Display", family: "Fraunces", weight: 600 },
    { id: "body", name: "Body", family: "DM Sans", weight: 400 },
  ],
  radii: [{ id: "pill", name: "Pill", value: 9999 }],
  logos: [],
};

describe("sizes", () => {
  it("reads px and writes them back", () => {
    expect(pxNumber("280px")).toBe(280);
    expect(pxNumber("12")).toBe(12);
    expect(pxNumber("auto")).toBeNull();
  });

  it("tells Fixed, Hug and Fill apart", () => {
    expect(sizeMode("280px")).toBe("fixed");
    expect(sizeMode(undefined)).toBe("hug");
    expect(sizeMode("fit-content")).toBe("hug");
    expect(sizeMode("100%")).toBe("fill");
    expect(sizeValue("hug", 280)).toBeNull();
    expect(sizeValue("fixed", 279.6)).toBe("280px");
    expect(sizeValue("fill", 280)).toBe("100%");
  });

  it("reads and writes padding", () => {
    expect(boxSides("44px")).toEqual([44, 44, 44, 44]);
    expect(boxSides("22px 44px")).toEqual([22, 44, 22, 44]);
    expect(boxSides("1px 2px 3px")).toEqual([1, 2, 3, 2]);
    expect(boxShorthand([22, 44, 22, 44])).toBe("22px 44px");
    expect(boxShorthand([8, 8, 8, 8])).toBe("8px");
    expect(paddingOf({ padding: "22px 44px", "padding-top": "10px" })).toEqual([10, 44, 22, 44]);
    expect(paddingStyles([0, 12, 0, 12])).toEqual({ padding: "0px 12px", "padding-top": null, "padding-right": null, "padding-bottom": null, "padding-left": null });
  });
});

describe("brand values", () => {
  it("finds the brand variable a value is, fallback or not", () => {
    expect(brandVariable("var(--brand-primary)")).toBe("primary");
    expect(brandVariable("var(--brand-color-green-300, #6EE7B7)")).toBe("color-green-300");
    expect(brandVariable("var(--brand-font-display, var(--brand-font-body, sans-serif))")).toBe("font-display");
    expect(brandVariable("#FFFFFF")).toBeNull();
    expect(brandVariable("var(--other)")).toBeNull();
    expect(varFallback("var(--brand-muted, #EEF0FF)")).toBe("#EEF0FF");
    expect(varFallback("var(--brand-muted)")).toBeNull();
  });

  it("names a color from the kit, as Brand when it is a variable", () => {
    expect(colorLabel("var(--brand-color-green-300)", kit)).toMatchObject({ label: "Green 300", brand: true, swatch: "#6EE7B7" });
    expect(colorLabel("var(--brand-primary)", kit)).toMatchObject({ label: "Indigo 600", brand: true });
    expect(colorLabel("#6ee7b7", kit)).toMatchObject({ label: "Green 300", brand: false });
    expect(colorLabel("#123456", kit)).toMatchObject({ label: "#123456", brand: false, color: null });
    expect(colorLabel("var(--brand-muted, #EEF0FF)", kit)).toMatchObject({ label: "muted", brand: true, swatch: "#EEF0FF" });
    expect(colorLabel("#6EE7B7", null)).toMatchObject({ label: "#6EE7B7", color: null });
  });

  it("writes kit colors and fonts as variables", () => {
    expect(colorVar({ id: "green-300" })).toBe("var(--brand-color-green-300)");
    expect(fontVar({ id: "display" })).toBe("var(--brand-font-display)");
  });

  it("normalizes colors and reads their opacity", () => {
    expect(normalizeHex("#abc")).toBe("#AABBCC");
    expect(normalizeHex("#6ee7b780")).toBe("#6EE7B7");
    expect(normalizeHex("rgb(255, 0, 16)")).toBe("#FF0010");
    expect(normalizeHex("white")).toBe("#FFFFFF");
    expect(normalizeHex("linear-gradient(red, blue)")).toBeNull();
    expect(colorAlpha("#00000080")).toBe(50);
    expect(colorAlpha("rgba(0, 0, 0, 0.25)")).toBe(25);
    expect(colorAlpha("transparent")).toBe(0);
    expect(colorAlpha("#000")).toBe(100);
  });

  it("names a font and its weight, from the kit when it is a variable", () => {
    expect(fontLabel({ "font-family": "var(--brand-font-body)", "font-weight": "700" }, kit)).toMatchObject({ family: "DM Sans", label: "DM Sans · Bold" });
    expect(fontLabel({ "font-family": "var(--brand-font-display)" }, kit)).toMatchObject({ label: "Fraunces · SemiBold" });
    expect(fontLabel({ "font-family": "'Inter', sans-serif" }, kit)).toMatchObject({ family: "Inter", label: "Inter · Regular", brand: null });
    expect(firstFamily('"DM Sans", sans-serif')).toBe("DM Sans");
    expect(weightName("bold")).toBe("Bold");
    expect(weightName(500)).toBe("Medium");
  });
});
