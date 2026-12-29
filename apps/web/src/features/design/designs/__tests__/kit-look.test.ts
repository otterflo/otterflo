import { describe, expect, it } from "vitest";
import type { BrandKit } from "@otterflo/design";
import { takesDarkText } from "../../brand-kit/labels";
import { kitLogo, kitLook, nameSize } from "../kit-look";
import { logoGround } from "../logo-ground";

const kit = (over: Partial<BrandKit> = {}): BrandKit => ({ format: 1, name: "Acme", colors: [], fonts: [], radii: [], logos: [], ...over });
const color = (id: string, value: string, role?: BrandKit["colors"][number]["role"]) => ({ id, name: id, value, ...(role ? { role } : {}) });
const font = (id: string, family: string, weight?: number) => ({ id, name: id, family, ...(weight ? { weight } : {}) });

describe("a brand kit's picture", () => {
  it("shows its name on its main color, its first five colors, its letters and its weights", () => {
    const look = kitLook(
      kit({
        colors: [
          color("ink", "#1D1633", "text"),
          color("purple", "#6D48D6", "primary"),
          color("sun", "#F6C453", "accent"),
          color("white", "#FFFFFF"),
          color("lavender", "#F1EDFB"),
          color("sixth", "#00FF00"),
        ],
        fonts: [font("body", "Inter", 400), font("display", "Inter", 700)],
      }),
    );
    expect(look.main).toMatchObject({ name: "purple", color: "#6D48D6", darkText: false });
    expect(look.ink).toBe("#1D1633");
    expect(look.swatches.map(({ name, darkText, light }) => [name, darkText, light])).toEqual([
      ["ink", false, false],
      ["purple", false, false],
      ["sun", true, false],
      ["white", true, true],
      ["lavender", true, true],
    ]);
    expect(look.letters).toEqual(["Inter", "Bold", "Regular"]);
  });

  it("names the other family instead of the weights when it has two", () => {
    expect(kitLook(kit({ fonts: [font("display", "Fraunces", 600), font("body", "DM Sans")] })).letters).toEqual(["Fraunces", "DM Sans"]);
  });

  it("has something to show for a kit with next to nothing in it", () => {
    expect(kitLook(kit())).toEqual({ name: "Acme", main: { name: "", color: "#6B7280", darkText: false, light: false }, ink: "#14142B", swatches: [], family: null, letters: [] });
    // Its text is white: a mark can't stand on that.
    expect(kitLook(kit({ colors: [color("paper", "#FFFFFF", "text")] })).ink).toBe("#14142B");
  });

  it("leaves out a color it can't read, so nothing in a kit's file is drawn as it is written there", () => {
    const look = kitLook(kit({ colors: [color("odd", "oklch(0.7 0.1 200)", "primary"), color("red", "rgb(255 0 0)")] }));
    expect(look.swatches.map((each) => each.color)).toEqual(["#FF0000"]);
    expect(look.main.color).toBe("#FF0000");
  });

  it("sets a long name smaller, so it shows whole", () => {
    expect(["Acme", "Northwind", "Harbor and Sons", "Harbor and Sons of the Long Name"].map(nameSize)).toEqual([38, 31, 22, 14]);
  });

  it("prefers its mark", () => {
    expect(kitLogo(["logo.png", "logos/acme-mark.svg"])).toBe("logos/acme-mark.svg");
    expect(kitLogo(["logo.png", "logos/acme-wordmark.svg"])).toBe("logo.png");
    // Its folder's name says nothing about the logo.
    expect(kitLogo(["full.png", "marks/other.png"])).toBe("full.png");
    expect(kitLogo([])).toBeNull();
  });
});

describe("what a logo stands on", () => {
  const INK = "#1D1633";
  const pixels = (...colors: Array<[number, number, number, number?]>) => colors.flatMap(([r, g, b, a = 255]) => [r, g, b, a]);
  const ink: [number, number, number] = [29, 22, 51];
  const purple: [number, number, number] = [109, 72, 214];
  const white: [number, number, number] = [255, 255, 255];
  const nothing: [number, number, number, number] = [0, 0, 0, 0];

  it("is the dark ground for a mark with a ground of its own, and for a white one", () => {
    expect(logoGround(pixels(purple, purple, white, nothing), INK)).toBe("ink");
    expect(logoGround(pixels(white, nothing), INK)).toBe("ink");
    expect(logoGround(pixels(purple), INK)).toBe("ink");
  });

  it("is white for dark letters, also beside a colored mark", () => {
    expect(logoGround(pixels(ink, ink, nothing), INK)).toBe("white");
    expect(logoGround(pixels(purple, white, ink, ink, ink), INK)).toBe("white");
    // What can't be seen anyway doesn't count.
    expect(logoGround(pixels([255, 255, 255, 40], [255, 255, 255, 40], ink), INK)).toBe("white");
  });
});

describe("letters on a color", () => {
  it("are dark on yellow and pale colors, and white on the others", () => {
    expect(["#F6C453", "#FFFFFF", "#F1EDFB", "#34E0A1"].map(takesDarkText)).toEqual([true, true, true, true]);
    expect(["#6D48D6", "#3B82F6", "#E11D48", "#14142B", "not a color"].map(takesDarkText)).toEqual([false, false, false, false, false]);
  });
});
