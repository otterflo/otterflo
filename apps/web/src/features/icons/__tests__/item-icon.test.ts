import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ColorIcon } from "@otterflo/ui/components/color-icon";
import { inkFor } from "@otterflo/ui/lib/icon-crop";
import { parseIcon } from "../icon-value";
import { IconGlyph, pictureStyle } from "../item-icon";

const SLOTS = [11, 12, 14, 16, 20, 28, 40, 48];

const glyph = (icon: string, props: { size?: number; className?: string } = {}) => renderToStaticMarkup(createElement(IconGlyph, { value: parseIcon(icon)!, ...props }));
/** How many of a drawing's units fill its slot. */
const units = (html: string) => /viewBox="\S+ \S+ (\S+) /.exec(html)?.[1];

afterEach(() => {
  vi.unstubAllGlobals();
  vi.resetModules();
});

describe("a picked icon beside the colorful ones", () => {
  it.each(["icon:of-star:red", "icon:rocket:blue"])("draws %s as large as a colorful icon in the same slot", (icon) => {
    for (const size of SLOTS) {
      const html = glyph(icon, { size });
      expect(units(html), `${size}px`).toBe(units(renderToStaticMarkup(createElement(ColorIcon, { name: "folder", size }))));
      expect(html).toContain(`width:${size}px;height:${size}px`);
      // It reaches past a row's slot, so its own box must not cut it.
      expect(html).toMatch(/class="[^"]*\boverflow-visible\b/);
    }
  });

  it.each([
    ["Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7)", 0.92],
    ["Mozilla/5.0 (Windows NT 10.0; Win64; x64)", 1.1],
  ])("sizes an emoji by how large the system draws it: %s", async (userAgent, ink) => {
    vi.stubGlobal("navigator", { userAgent });
    vi.resetModules();
    const { IconGlyph: Fresh } = await import("../item-icon");
    for (const size of SLOTS) {
      const html = renderToStaticMarkup(createElement(Fresh, { value: { kind: "emoji", emoji: "🦦" }, size }));
      const [, type, scale] = /font-size:([\d.]+)px;transform:scale\(([\d.]+)\)/.exec(html)!;
      expect(Number(type) * Number(scale) * ink, `${size}px`).toBeCloseTo(inkFor(size), 1);
      // Safari draws an emoji typed below 24px larger than its type, which would cut it off.
      expect(Number(type)).toBeGreaterThanOrEqual(48);
      expect(html).toContain(`width:${size}px;height:${size}px`);
    }
  });

  it("draws a picture a little smaller, in whole pixels, in the middle of its slot", () => {
    expect([14, 16, 20, 28, 40].map((slot) => pictureStyle(slot).width)).toEqual([12, 16, 18, 22, 32]);
    for (const slot of SLOTS) {
      const { width, height } = pictureStyle(slot);
      expect(height).toBe(width);
      expect((slot - Number(width)) % 2, `${slot}px`).toBe(0);
      expect(Number(width), `${slot}px`).toBeLessThan(inkFor(slot) + 1);
    }
  });

  it("takes its slot from a size class before a size", () => {
    expect(glyph("icon:of-star:red", { className: "size-3 mt-px", size: 40 })).toContain("width:12px;height:12px");
    expect(glyph("🦦", { className: "size-3 mt-px" })).toContain("width:12px;height:12px");
  });
});
