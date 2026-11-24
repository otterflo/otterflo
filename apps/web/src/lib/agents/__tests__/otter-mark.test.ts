import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { OtterMark } from "@otterflo/ui/components/otter-mark";
import { AgentLogo } from "../agent-logo";

describe("the otter", () => {
  it("is the logo's ink glyph by default: the foreground colour, no tile, details cut out", () => {
    const html = renderToStaticMarkup(createElement(OtterMark, { size: 20, title: "Otterflo" }));
    expect(html).toContain('data-variant="glyph"');
    expect(html).toContain('viewBox="3.2 3.18 25.6 25.6"');
    expect(html).toContain('fill="currentColor"');
    expect(html).toContain("text-foreground");
    expect(html).toContain("<mask");
    expect(html).not.toContain("linearGradient");
    expect(html).toContain('aria-label="Otterflo"');
  });

  it("keeps the tile for the built-in agent beside other agents' tiles", () => {
    const html = renderToStaticMarkup(createElement(AgentLogo, { agent: { id: "otterflo", name: "Otterflo", harness: "otterflo" } as never }));
    expect(html).toContain('data-variant="tile"');
    expect(html).toContain("linearGradient");
  });
});
