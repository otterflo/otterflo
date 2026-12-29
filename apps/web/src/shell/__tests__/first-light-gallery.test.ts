import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, describe, expect, it, vi } from "vitest";
import { FirstLightGallery } from "../first-light-gallery";

function gallery(hash: string) {
  vi.stubGlobal("location", { hash });
  return renderToStaticMarkup(createElement(FirstLightGallery));
}

afterEach(() => vi.unstubAllGlobals());

describe("First Light component gallery", () => {
  it.each(["foundations", "controls", "catalog", "chat", "tasks", "plugins", "design"])("can open the %s example by link", (id) => {
    const page = gallery(`#${id}`);
    expect(page).toContain(`href="#${id}" aria-current="page"`);
    expect(page.match(/aria-current="page"/g)).toHaveLength(1);
  });

  it("shows the component families on demand", () => {
    const page = gallery("#catalog");
    expect(page).toContain('aria-label="Component categories"');
    expect(page).toContain('aria-label="Access"');
    expect(page).not.toContain('aria-label="Access, open"');
    for (const title of ["Actions and forms", "Data display", "Navigation and layout", "Overlays", "Otterflo pieces", "Tasks"]) {
      expect(page).toContain(title);
    }
    expect(gallery("#chat")).not.toContain('aria-label="Component categories"');
  });

  it("defaults to the logo and foundations for unknown links", () => {
    const page = gallery("#unknown");
    expect(page).toContain('href="#foundations" aria-current="page"');
    expect(page).toContain('data-slot="otter-lockup"');
    expect(page).toContain('data-slot="otter-logo"');
  });

  it("shows all five sidebar icons and uses a page's icon for the reply attachment", () => {
    const page = gallery("#foundations");
    const samples = page.slice(page.indexOf("File icons"), page.indexOf("</ul>", page.indexOf("File icons")));
    for (const name of ["doc", "sheets", "designs", "tasks", "project"]) {
      expect(samples).toContain(`data-name="${name}"`);
    }
    expect(page).toMatch(/data-slot="agent-review"[^]*?data-name="doc"[^]*?<\/svg><span[^>]*>Launch brief\.md<\/span>/);
  });

  it("starts in light mode and keeps the theme switch on a direct link", () => {
    const page = gallery("#design");
    expect(page).toMatch(/class="light [^"]*bg-background/);
    expect(page).not.toContain('style="--background:');
    expect(page).toContain('aria-label="Dark mode"');
    expect(page).not.toContain('data-slot="halftone-sea"');
  });

  it("uses the otter's face for Automatic and for Auto", () => {
    const page = gallery("#chat");
    expect(page).toMatch(/data-slot="otter-face"(?:(?!<svg )[^])*<\/svg>Automatic/);
    expect(page).toMatch(/data-slot="otter-face"(?:(?!<svg )[^])*<\/svg><span[^>]*>Auto<\/span>/);
  });

  it("uses the shared patterns with local, branded data", () => {
    const page = gallery("#plugins");
    expect(page).toContain('data-slot="agent-review"');
    expect(page).toContain('data-slot="task-group"');
    expect(page).toContain('aria-label="Connect Slack"');
    expect(page).toContain('aria-label="Manage Shopify"');
    expect(page).toContain('data-slot="design-toolbar"');
    expect(page).not.toContain('src="https://');
  });
});
