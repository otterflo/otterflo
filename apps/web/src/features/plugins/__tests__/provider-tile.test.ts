import { createElement, type ComponentProps } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { GROUPS } from "../format";
import { APP_GLYPHS, GLYPHS } from "../provider-glyphs";
import { hasMark, ProviderTile } from "../provider-tile";

function render(provider: string, options: Omit<ComponentProps<typeof ProviderTile>, "provider"> = {}) {
  return renderToStaticMarkup(createElement(ProviderTile, { provider, ...options }));
}

describe("Plugin marks", () => {
  it("keeps provider identity ahead of the group when a provider has its own mark", () => {
    for (const provider of ["github", "postgres", "notion", "imap"]) {
      const html = render(provider, { group: "more" });
      expect(hasMark(provider)).toBe(true);
      expect(html).toContain("<svg");
      expect(html).not.toContain('data-kind="more"');
    }
    expect(render("github")).toContain(GLYPHS.github);
    expect(render("postgres")).toContain(GLYPHS.postgres);
    expect(render("imap")).toContain('data-kind="imap"');
  });

  it("draws the local artwork without an extra background at chip, row and header sizes", () => {
    for (const provider of ["gmail", "shopify", "google-drive", "slack", "linear", "dropbox"]) {
      for (const size of [14, 28, 44]) {
        const html = render(provider, { size, group: "more", className: "opacity-45" });
        expect(hasMark(provider)).toBe(true);
        expect(html).toContain("<img");
        expect(html).toContain('data-slot="provider-tile"');
        expect(html).toContain(`data-provider="${provider}"`);
        expect(html).toContain(`width:${size}px;height:${size}px`);
        expect(html).toContain("opacity-45");
        expect(html).not.toMatch(/background|bg-white|bg-muted/);
      }
    }
  });

  it("uses every Browse group as a fallback and the plugin symbol without a group", () => {
    expect(hasMark("sample-app")).toBe(false);
    for (const { id } of GROUPS) {
      expect(render("sample-app", { group: id })).toContain(`data-kind="${id}"`);
    }
    expect(render("sample-app")).toContain('data-kind="plugin"');
  });

  it("draws Discover's apps on their brand color, and a neutral letter where no license-safe mark exists", () => {
    const hubspot = render("hubspot", { size: 28 });
    expect(hasMark("hubspot")).toBe(true);
    expect(hubspot).toContain(APP_GLYPHS.hubspot!.path);
    expect(hubspot).toContain('fill="#FF7A59"');
    expect(render("intercom")).toContain('fill="#0E0F12"');
    const salesforce = render("salesforce", { size: 28 });
    expect(hasMark("salesforce")).toBe(true);
    expect(salesforce).toContain('data-glyph="letter"');
    expect(salesforce).toContain(">S<");
  });
});
