import type { BrandKit, BrandWarning } from "@otterflo/design";
import { describe, expect, it } from "vitest";
import { resolveSuggestion, suggestionName, swapOp, swapStyles, warningKey, warningLabel } from "../swap";

const KIT: BrandKit = {
  format: 1,
  name: "Fernway",
  colors: [
    { id: "indigo-600", name: "Indigo 600", value: "#4338CA", role: "primary" },
    { id: "fern-500", name: "Fern 500", value: "#34D399", role: "accent" },
    { id: "ink-900", name: "Ink 900", value: "#14142B", role: "text" },
  ],
  fonts: [
    { id: "display", name: "Display", family: "Fraunces", weight: 600 },
    { id: "body", name: "Body", family: "DM Sans", weight: 400 },
  ],
  radii: [{ id: "card", name: "Card", value: 24 }],
  logos: [],
};

const font: BrandWarning = { kind: "off-brand-font", oid: "d4e5f6", value: "Arial", suggestion: "var(--brand-font-display)" };
const color: BrandWarning = { kind: "off-brand-color", oid: "g7h8i9", value: "#6366F1", suggestion: "var(--brand-color-indigo-600)" };

describe("brand warnings", () => {
  it("names what a suggestion stands for", () => {
    expect(suggestionName("var(--brand-font-display)", KIT)).toBe("Fraunces");
    expect(suggestionName("var(--brand-color-indigo-600)", KIT)).toBe("Indigo 600");
    expect(suggestionName("var(--brand-accent)", KIT)).toBe("Fern 500");
    expect(suggestionName("var(--brand-radius-card)", KIT)).toBe("Card");
    expect(suggestionName("var(--brand-color-gone)", KIT)).toBeNull();
    expect(suggestionName("#4338CA", KIT)).toBeNull();
    expect(suggestionName("var(--brand-primary)", null)).toBeNull();
  });

  it("resolves a suggestion to what it draws as", () => {
    expect(resolveSuggestion("var(--brand-color-indigo-600)", KIT)).toBe("#4338CA");
    expect(resolveSuggestion("var(--brand-primary)", KIT)).toBe("#4338CA");
    expect(resolveSuggestion("var(--brand-font-display)", KIT)).toBe('"Fraunces", serif');
    expect(resolveSuggestion("var(--brand-font-body)", KIT)).toBe('"DM Sans", sans-serif');
    expect(resolveSuggestion("var(--brand-color-gone)", KIT)).toBeNull();
  });

  it("says what is off-brand and what to use", () => {
    expect(warningLabel(font, KIT)).toBe("Off-brand font · use Fraunces?");
    expect(warningLabel(color, KIT)).toBe("Off-brand color · use Indigo 600?");
    expect(warningLabel({ ...color, suggestion: "var(--brand-color-gone)" }, KIT)).toBe("Off-brand color");
  });

  it("swaps a font family for the kit's font", () => {
    expect(swapStyles({ styles: { "font-family": "Arial, sans-serif", "font-size": "20px" } }, font)).toEqual({
      "font-family": "var(--brand-font-display)",
    });
    expect(swapStyles({ styles: { "font-size": "20px" } }, font)).toBeNull();
  });

  it("swaps each place the color is written, in any notation", () => {
    expect(
      swapStyles(
        {
          styles: {
            background: "#6366f1",
            "border-color": "rgb(99, 102, 241)",
            "box-shadow": "0 0 0 1px #6366F1, 0 1px 2px #000",
            color: "#FFFFFF",
          },
        },
        color,
      ),
    ).toEqual({
      background: "var(--brand-color-indigo-600)",
      "border-color": "var(--brand-color-indigo-600)",
      "box-shadow": "0 0 0 1px var(--brand-color-indigo-600), 0 1px 2px #000",
    });
  });

  it("swaps a named color written as a word", () => {
    const red: BrandWarning = { kind: "off-brand-color", oid: "g7h8i9", value: "red", suggestion: "var(--brand-primary)" };
    expect(swapStyles({ styles: { color: "red", border: "1px solid Red", "text-decoration-color": "darkred" } }, red)).toEqual({
      color: "var(--brand-primary)",
      border: "1px solid var(--brand-primary)",
    });
  });

  it("overrides an SVG text's font attribute with a style", () => {
    expect(swapStyles({ styles: {}, attrs: { "font-family": "Arial" } }, font)).toEqual({ "font-family": "var(--brand-font-display)" });
  });

  it("overrides an SVG paint attribute with a style", () => {
    expect(swapStyles({ styles: {}, attrs: { fill: "#6366F1", d: "M0 0" } }, color)).toEqual({ fill: "var(--brand-color-indigo-600)" });
  });

  it("has nothing to swap when the color is gone", () => {
    expect(swapStyles({ styles: { color: "#14142B" } }, color)).toBeNull();
    expect(swapOp({ styles: { color: "#14142B" } }, color)).toBeNull();
  });

  it("makes one styles operation", () => {
    expect(swapOp({ styles: { background: "#6366F1" } }, color)).toEqual({
      op: "styles",
      oid: "g7h8i9",
      styles: { background: "var(--brand-color-indigo-600)" },
    });
  });

  it("keys a warning by artboard, element and value", () => {
    expect(warningKey("k3f9x2ab", color)).toBe("k3f9x2ab:g7h8i9:off-brand-color:#6366f1");
  });
});
