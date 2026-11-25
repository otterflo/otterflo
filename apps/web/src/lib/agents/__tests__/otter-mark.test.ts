import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { OtterLockup } from "@otterflo/ui/components/otter-lockup";
import { OtterMark, otterCut } from "@otterflo/ui/components/otter-mark";
import { AgentLogo } from "../agent-logo";

const mark = (props: Parameters<typeof OtterMark>[0]) => renderToStaticMarkup(createElement(OtterMark, props));

// Pieces of the mark's path (brands/otterflo/mark-v2): a whisker and the mouth.
const WHISKER = "M0.576 12.373";
const MOUTH = "M13.43 13.4";

describe("the otter (L-IO-10)", () => {
  it("is the ink glyph by default: the foreground color, no tile, the cut-outs in one shape", () => {
    const html = mark({ size: 40, title: "Otterflo" });
    expect(html).toContain('data-variant="glyph"');
    expect(html).toContain('data-cut="full"');
    expect(html).toContain('viewBox="0 0 29.46 16.2"');
    expect(html).toContain('width="40"');
    expect(html).toContain('height="22"');
    expect(html).toContain('fill="currentColor"');
    expect(html).toContain('fill-rule="nonzero"');
    expect(html).toContain(WHISKER);
    expect(html).toContain(MOUTH);
    expect(html).toContain("text-foreground");
    expect(html).not.toContain("linearGradient");
    expect(html).toContain('aria-label="Otterflo"');
  });

  it("uses the whole-pixel title-bar cut at 20 px: whiskers, no mouth", () => {
    const html = mark({ size: 20 });
    expect(html).toContain('data-cut="title-bar"');
    expect(html).toContain('viewBox="0 0 20 11"');
    expect(html).toContain('height="11"');
    expect(html).toContain("<mask");
    expect(html).toContain("rotate(10 1.5 9)");
    expect(html).not.toContain(MOUTH);
    expect(html).toContain('aria-hidden="true"');
  });

  it("drops the whiskers at 16 px", () => {
    const html = mark({ size: 16 });
    expect(html).toContain('data-cut="small"');
    expect(html).toContain('viewBox="1.2 0 17.6 11"');
    expect(html).not.toContain("rotate(");
    expect(html).not.toContain(MOUTH);
  });

  it("fills a tile 70%, 80% below 48 px, and 86% without whiskers below 24 px", () => {
    const large = mark({ size: 64, variant: "tile" });
    expect(large).toContain('data-cut="tile-70"');
    expect(large).toContain("scale(0.76)");
    expect(large).toContain(WHISKER);
    expect(large).toContain("linearGradient");

    expect(mark({ size: 32, variant: "tile" })).toContain("scale(0.8686)");

    const small = mark({ size: 16, variant: "tile" });
    expect(small).toContain('data-cut="tile-favicon"');
    expect(small).toContain("scale(1.0585)");
    expect(small).not.toContain(WHISKER);
    expect(small).toContain(MOUTH);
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
      "tile-80",
      "tile-80",
      "tile-70",
      "tile-70",
    ]);
  });

  it("keeps the tile for the built-in agent beside other agents' tiles", () => {
    const html = renderToStaticMarkup(createElement(AgentLogo, { agent: { id: "otterflo", name: "Otterflo", harness: "otterflo" } as never }));
    expect(html).toContain('data-variant="tile"');
    expect(html).toContain("linearGradient");
  });
});

describe("the lockup", () => {
  it("is the mark and the outlined word in one color, sized by cap height", () => {
    const html = renderToStaticMarkup(createElement(OtterLockup, { capHeight: 24 }));
    expect(html).toContain('data-slot="otter-lockup"');
    expect(html).toContain('aria-label="Otterflo"');
    expect(html).toContain('viewBox="0 0 343.526 53.091"');
    expect(html).toContain('width="171.76"');
    expect(html).toContain(WHISKER);
    expect(html.match(/fill="currentColor"/g)).toHaveLength(2);
    expect(html).not.toContain("<text");
  });
});
