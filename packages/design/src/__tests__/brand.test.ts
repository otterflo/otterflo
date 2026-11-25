import { describe, expect, it } from "vitest";
import { brandCss, checkBrand, normalizeColor, parseTokens } from "../brand.js";
import { parseArtboard } from "../sanitize.js";
import type { BrandKit } from "../types.js";

const TOKENS = {
  format: 1,
  name: "Fernway",
  colors: [
    { id: "indigo-600", name: "Indigo 600", value: "#4338CA", role: "primary" },
    { id: "fern-500", name: "Fern 500", value: "#34D399", role: "accent" },
    { id: "ink-900", name: "Ink 900", value: "#14142B", role: "text" },
    { id: "white", name: "White", value: "#FFFFFF", role: "background" },
  ],
  fonts: [
    { id: "display", name: "Display", family: "Fraunces", weight: 600, sizes: [96, 64, 40], files: ["fonts/Fraunces-SemiBold.woff2"] },
    { id: "body", name: "Body", family: "DM Sans", weight: 400, sizes: [24, 18, 14], files: ["fonts/DMSans-Regular.woff2"] },
  ],
  radii: [
    { id: "small", name: "Small", value: 8 },
    { id: "pill", name: "Pill", value: 9999 },
  ],
  logos: ["logo.png", "logos/mark.svg"],
};
const kit = parseTokens(JSON.stringify(TOKENS))!;

describe("parseTokens", () => {
  it("reads tokens.json", () => {
    expect(kit).toEqual(TOKENS);
  });

  it("leaves out entries that could break out of a stylesheet or the kit folder", () => {
    const odd = parseTokens(
      JSON.stringify({
        name: "X",
        colors: [
          { id: "ok", value: "rgb(1, 2, 3)" },
          { id: "evil", value: "red; } body { background: url(http://x.example)" },
          { id: "Bad Id", value: "#000" },
          { id: "ok", value: "#111" },
          { id: "role", value: "#222", role: "hero" },
        ],
        fonts: [{ id: "f", family: 'Evil"; } *{' }, { id: "g", family: "Inter", files: ["../secret.woff2", "/abs.woff2", "fonts/ok.woff2"] }],
        radii: [{ id: "r", value: -1 }, { id: "s", value: 4 }],
        logos: ["../up.png", "logo.png"],
      }),
    )!;
    expect(odd.colors).toEqual([
      { id: "ok", name: "ok", value: "rgb(1, 2, 3)" },
      { id: "role", name: "role", value: "#222" },
    ]);
    expect(odd.fonts).toEqual([{ id: "g", name: "g", family: "Inter", files: ["fonts/ok.woff2"] }]);
    expect(odd.radii).toEqual([{ id: "s", name: "s", value: 4 }]);
    expect(odd.logos).toEqual(["logo.png"]);
    expect(parseTokens("nope")).toBeNull();
  });
});

describe("brandCss", () => {
  it("makes a variable for every color, font, radius and role", () => {
    const css = brandCss(kit);
    expect(css).toContain(":root, :host {");
    for (const line of [
      "--brand-color-indigo-600: #4338CA;",
      "--brand-primary: #4338CA;",
      "--brand-accent: #34D399;",
      "--brand-text: #14142B;",
      "--brand-background: #FFFFFF;",
      '--brand-font-display: "Fraunces", serif;',
      '--brand-font-body: "DM Sans", sans-serif;',
      "--brand-radius-pill: 9999px;",
    ]) {
      expect(css).toContain(line);
    }
    expect(css).not.toContain("--brand-muted");
  });

  it("writes @font-face rules for the font files it is given URLs for", () => {
    const css = brandCss(kit, { fontUrl: (file) => (file.includes("Fraunces") ? "blob:http://app/1" : 'bad")') });
    expect(css).toContain('@font-face { font-family: "Fraunces"; font-weight: 600; src: url("blob:http://app/1"); font-display: block; }');
    expect(css.match(/@font-face/g)).toHaveLength(1);
  });
});

describe("checkBrand", () => {
  const artboard = parseArtboard(
    '<div data-artboard data-oid="k3f9x2ab" style="width: 100px; height: 100px; background: var(--brand-primary, #123456);">' +
      '<h1 data-oid="head01" style="color: #4338ca; font-family: Georgia, serif; border: 1px solid rgb(255, 0, 0);">A</h1>' +
      '<p data-oid="body01" style="color: white; background: transparent; font-family: \'DM Sans\'; box-shadow: 0 1px 2px #000;">B</p>' +
      '<p data-oid="body02" style="font-family: var(--brand-font-body); color: #3f3fc0; font-size: 40px;">C</p>' +
      '<p data-oid="body03" style="font-family: Inter; background-color: #fff;">D</p>' +
      '<svg data-oid="vec001"><path data-oid="pth001" fill="#00ff00"></path></svg></div>',
  );

  it("warns about colors and fonts off the kit, naming the nearest kit color or the font for the role", () => {
    expect(checkBrand(artboard, kit)).toEqual([
      { kind: "off-brand-font", oid: "head01", value: "Georgia, serif", suggestion: "var(--brand-font-display)" },
      { kind: "off-brand-color", oid: "head01", value: "rgb(255, 0, 0)", suggestion: expect.stringMatching(/^var\(--brand-/) },
      { kind: "off-brand-color", oid: "body02", value: "#3f3fc0", suggestion: "var(--brand-primary)" },
      { kind: "off-brand-font", oid: "body03", value: "Inter", suggestion: "var(--brand-font-body)" },
      { kind: "off-brand-color", oid: "pth001", value: "#00ff00", suggestion: "var(--brand-accent)" },
    ]);
  });

  it("has nothing to say without a kit", () => {
    expect(checkBrand(artboard, null)).toEqual([]);
  });

  it("reads an artboard's HTML too", () => {
    expect(checkBrand('<div data-artboard><p style="color: #ff0000">x</p></div>', kit as BrandKit)).toHaveLength(1);
  });
});

describe("normalizeColor", () => {
  it.each([
    ["#abc", "#AABBCC"],
    ["#AABBCCDD", "#AABBCC"],
    ["red", "#FF0000"],
    ["rgb(67, 56, 202)", "#4338CA"],
    ["rgba(67 56 202 / 50%)", "#4338CA"],
    ["rgb(100%, 0%, 0%)", "#FF0000"],
    ["hsl(0, 100%, 50%)", "#FF0000"],
    ["oklch(0.5 0.2 270)", null],
  ])("%s → %s", (value, expected) => {
    expect(normalizeColor(value)).toBe(expected);
  });
});
