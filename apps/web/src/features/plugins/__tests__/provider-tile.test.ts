import { createElement, type ComponentProps } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { GROUPS } from "../format";
import { APP_GLYPHS } from "../provider-glyphs";
import { ProviderTile } from "../provider-tile";

function render(provider: string, options: Omit<ComponentProps<typeof ProviderTile>, "provider"> = {}) {
  return renderToStaticMarkup(createElement(ProviderTile, { provider, ...options }));
}

describe("Plugin marks", () => {
  it("keeps provider identity ahead of the group when a provider has its own mark", () => {
    for (const provider of ["github", "postgres", "notion", "imap"]) {
      const html = render(provider, { group: "more" });
      expect(html).toContain("<svg");
      expect(html).not.toContain('data-kind="more"');
    }
    expect(render("github")).toContain(APP_GLYPHS.github!.path);
    expect(render("postgres")).toContain(APP_GLYPHS.postgres!.path);
    expect(render("imap")).toContain(APP_GLYPHS.imap!.path);
  });

  it("draws every app's mark on its brand's color, at chip, row and header sizes", () => {
    for (const provider of ["gmail", "google-gmail", "imap", "shopify", "google-drive", "drive", "slack", "linear", "dropbox", "github", "notion", "postgres"]) {
      for (const size of [14, 28, 56]) {
        const html = render(provider, { size, group: "more", className: "opacity-45" });
        expect(html).toContain('data-glyph="app"');
        expect(html).toContain('data-slot="provider-tile"');
        expect(html).toContain(`data-provider="${provider}"`);
        expect(html).toContain(`width:${size}px;height:${size}px`);
        expect(html).toContain("opacity-45");
      }
    }
    // A mailbox or a drive that another part of the app calls by its longer or shorter name is the same app.
    expect(render("google-gmail")).toContain(APP_GLYPHS.gmail!.path);
    expect(render("drive")).toContain(APP_GLYPHS["google-drive"]!.path);
  });

  it("edges the tiles that are nearly black, in dark and from the size where an edge can be seen", () => {
    for (const provider of ["slack", "zendesk", "github", "notion", "x"]) {
      expect(render(provider, { size: 34 })).toMatch(/dark:stroke-white/);
      expect(render(provider, { size: 16 })).not.toMatch(/dark:stroke-white/);
    }
    for (const provider of ["gmail", "hubspot", "google-drive"]) expect(render(provider, { size: 34 })).not.toMatch(/dark:stroke-white/);
  });

  it("uses every Browse group as a fallback and the plugin symbol without a group", () => {
    for (const { id } of GROUPS) {
      expect(render("sample-app", { group: id })).toContain(`data-kind="${id}"`);
    }
    expect(render("sample-app")).toContain('data-name="plugins"');
  });

  it("draws Discover's apps on their brand color, and a neutral letter where no license-safe mark exists", () => {
    const hubspot = render("hubspot", { size: 28 });
    expect(hubspot).toContain(APP_GLYPHS.hubspot!.path);
    expect(hubspot).toContain('fill="#FF7A59"');
    expect(render("intercom")).toContain('fill="#0E0F12"');
    const salesforce = render("salesforce", { size: 28 });
    expect(salesforce).toContain('data-glyph="letter"');
    expect(salesforce).toContain(">S<");
  });
});
