import { describe, expect, it } from "vitest";
import { pageInk } from "../page-ink";

describe("a color made for white, on the app's own surfaces", () => {
  it("is itself in light, and lighter in dark", () => {
    expect(pageInk("#0F766E")).toBe("light-dark(#0F766E, color-mix(in srgb, #0F766E 40%, white))");
  });

  it("is an icon or a line at 3:1 on a card in dark, whatever the color", () => {
    // Black is the darkest there is: 40% of it with white is a mid gray, on a card's #343434.
    const share = Number(/ (\d+)%, white\)\)$/.exec(pageInk("#000000"))![1]) / 100;
    const luminance = (gray: number) => ((gray + 0.055) / 1.055) ** 2.4;
    expect((luminance(1 - share) + 0.05) / (luminance(0x34 / 255) + 0.05)).toBeGreaterThanOrEqual(3);
  });
});
