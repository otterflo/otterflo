import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { OtterLockup } from "@otterflo/ui/components/otter-lockup";
import { OTTER_MARK_PATH, OtterMark, otterCut } from "@otterflo/ui/components/otter-mark";
import { AgentLogo } from "../agent-logo";

const mark = (props: Parameters<typeof OtterMark>[0]) => renderToStaticMarkup(createElement(OtterMark, props));

// Pieces of the mark's path (brands/otterflo/mark-v2): a whisker and the mouth.
const WHISKER = "M0.576 12.373";
const MOUTH = "M13.43 13.4";

describe("the otter face", () => {
  it("is the ink glyph by default: the foreground color, no tile, the cut-outs in one shape", () => {
    const html = mark({ size: 40, title: "Otterflo" });
    expect(html).toContain('data-variant="glyph"');
    expect(html).toContain('data-cut="full"');
    expect(html).toContain('viewBox="1.73 0 26 16.2"');
    expect(html).toContain('width="40"');
    expect(html).toContain('height="24.92"');
    expect(html).toContain('fill="currentColor"');
    expect(html).toContain('fill-rule="nonzero"');
    expect(html).not.toContain(WHISKER);
    expect(html).toContain(MOUTH);
    expect(html).toContain("text-foreground");
    expect(html).not.toContain("linearGradient");
    expect(html).toContain('aria-label="Otterflo"');
  });

  it.each([
    [12, 7.5],
    [16, 10],
    [17, 10.63],
    [20, 12.5],
    [23, 14.38],
  ])("uses the ear-to-ear compact face at %i px", (size, height) => {
    const html = mark({ size });
    expect(html).toContain('viewBox="1.2 0 17.6 11"');
    expect(html).toContain(`height="${height}"`);
    expect(html).toContain("<mask");
    expect(html).not.toContain("rotate(");
    expect(html).not.toContain(MOUTH);
    expect(html).toContain('aria-hidden="true"');
  });

  it.each([
    [64, 0.6],
    [48, 0.6],
    [32, 0.65],
    [24, 0.65],
    [16, 0.7],
  ])("keeps the face centered and correctly sized in a %i px tile", (size, fraction) => {
    const html = mark({ size, variant: "tile" });
    expect(html).not.toContain(WHISKER);
    expect(html.includes(MOUTH)).toBe(size >= 24);
    const transform = html.match(/translate\(16 15\.8\) scale\(([\d.]+)\) translate\(-14\.73 -8\.1\)/);
    expect(Number(transform?.[1]) * 26).toBeCloseTo(32 * fraction, 4);
  });

  it("draws tiles on the one brand blend token, with grain only above 32 px", () => {
    const large = mark({ size: 64, variant: "tile", className: "rounded-2xl" });
    expect(large).toContain("otterflo-blend-grain");
    expect(large).toContain("data-grain");
    expect(large).toContain("border-radius:23%");
    expect(large).not.toContain("linearGradient");

    for (const size of [32, 16]) {
      const html = mark({ size, variant: "tile" });
      expect(html).toMatch(/class="[^"]*\botterflo-blend\b/);
      expect(html).not.toContain("otterflo-blend-grain");
      expect(html).not.toContain("data-grain");
    }
  });

  it("picks the cut by size", () => {
    expect([12, 16, 17, 20, 23, 24, 40].map((size) => otterCut("glyph", size))).toEqual([
      "small",
      "small",
      "title-bar",
      "title-bar",
      "title-bar",
      "full",
      "full",
    ]);
    expect([13, 23, 24, 47, 48, 240].map((size) => otterCut("tile", size))).toEqual([
      "tile-favicon",
      "tile-favicon",
      "tile-65",
      "tile-65",
      "tile-60",
      "tile-60",
    ]);
  });

  it("keeps the tile for the built-in agent beside other agents' tiles", () => {
    const html = renderToStaticMarkup(createElement(AgentLogo, { agent: { id: "otterflo", name: "Otterflo", harness: "otterflo" } as never }));
    expect(html).toContain('data-variant="tile"');
    expect(html).toContain("otterflo-blend");
  });
});

describe("the lockup", () => {
  it("is the mark and the outlined word in one color, sized by cap height", () => {
    const html = renderToStaticMarkup(createElement(OtterLockup, { capHeight: 24 }));
    expect(html).toContain('data-slot="otter-lockup"');
    expect(html).toContain('aria-label="Otterflo"');
    // At a 24px cap height the face is 27px tall and the gap to the O is 8px.
    expect(html).toContain('viewBox="0 0 345.722 54"');
    expect(html).toContain('width="172.86"');
    expect(html).toContain('height="27"');
    expect(html).toContain(`d="${OTTER_MARK_PATH}"`);
    expect(html).not.toContain(WHISKER);
    expect(html).not.toContain("M1.846 20.573");
    const faceScale = Number(html.match(/scale\(([\d.]+)\)/)?.[1]);
    const wordShift = Number(html.match(/translate\(([-\d.]+) -5.4\) translate\(0 56.4\)/)?.[1]);
    expect((16.2 * faceScale) / 2).toBeCloseTo(27);
    expect((127.284 + wordShift - 26 * faceScale) / 2).toBeCloseTo(8);
    expect(html.match(/fill="currentColor"/g)).toHaveLength(2);
    expect(html).not.toContain("<text");
  });
});
