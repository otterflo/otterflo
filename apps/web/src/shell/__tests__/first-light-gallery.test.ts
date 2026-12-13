import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, describe, expect, it, vi } from "vitest";
import { AgentTile } from "@otterflo/ui/components/agent-tile";
import { OTTER_AGENT_PATH } from "@otterflo/ui/lib/agent-sparkle";
import { ICON_COLOR_KEYS, ICON_COLORS, ICON_NAMES } from "@/features/icons/icon-set";
import { searchFolderIcons } from "@/features/icons/folder-catalog";
import { FirstLightGallery } from "../first-light-gallery";
import { FirstLightTeamspaces } from "../first-light-teamspaces";

function gallery(hash: string) {
  vi.stubGlobal("location", { hash });
  return renderToStaticMarkup(createElement(FirstLightGallery));
}

afterEach(() => vi.unstubAllGlobals());

describe("First Light component gallery", () => {
  it.each(["foundations", "controls", "catalog", "chat", "tasks", "plugins", "design", "team-folders"])("can open the %s example by link", (id) => {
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

  it("defaults to the approved mark and foundations for unknown links", () => {
    const page = gallery("#unknown");
    expect(page).toContain('href="#foundations" aria-current="page"');
    expect(page).toContain('data-slot="otter-lockup"');
    expect(page).toContain('data-slot="otter-mark"');
  });

  it("shows all five sidebar icons and uses the Markdown glyph for the reply attachment", () => {
    const page = gallery("#foundations");
    const samples = page.slice(page.indexOf("File icons"), page.indexOf("</ul>", page.indexOf("File icons")));
    for (const kind of ["md", "csv", "design", "task", "project"]) {
      expect(samples).toContain(`data-kind="${kind}"`);
    }
    expect(page).toMatch(/data-slot="agent-review"[^]*?data-kind="md"[^]*?<\/svg><span[^>]*>Launch brief\.md<\/span>/);
  });

  it("pairs each department with a standalone mark and opens Product by default", () => {
    const page = renderToStaticMarkup(createElement(FirstLightTeamspaces));
    const sidebar = page.slice(page.indexOf('aria-label="Team Folders"'), page.indexOf('data-slot="tabs"'));
    expect([...sidebar.matchAll(/data-name="([a-z0-9-]+)"/g)].map((match) => match[1])).toEqual([
      "chart", "megaphone", "seo", "aeo", "gtm", "cube", "code", "frontend", "backend", "palette", "headset", "scales",
    ]);
    expect(page).toContain(">Product</h2>");
    expect(page).not.toContain('data-slot="team-square"');
  });

  it("shows all three choices and covers the expanded catalog and original icon colors", () => {
    const page = renderToStaticMarkup(createElement(FirstLightTeamspaces));
    for (const tab of ["Emoji", "Icons", "Upload"]) {
      expect(page).toContain(`>${tab}</button>`);
    }
    for (const key of ICON_COLOR_KEYS) {
      expect(page).toContain(`aria-label="${ICON_COLORS[key].label}"`);
    }
    const picker = page.slice(page.indexOf('aria-label="Otterflo icons"'));
    const names = [...picker.matchAll(/data-name="([a-z0-9-]+)"/g)].map((match) => match[1]);
    expect(names).toHaveLength(136);
    expect(new Set(names).size).toBe(136);
    for (const name of ICON_NAMES) {
      expect(names).toContain(name);
    }
    expect(searchFolderIcons("").map(({ title, icons }) => [title, icons.length])).toEqual([
      ["Teams", 16], ["Growth & marketing", 12], ["Engineering", 12], ["Revenue & success", 12],
      ["AI & data", 12], ["Product & creative", 12], ["Finance & people", 12], ["Operations & risk", 12],
      ["Industries", 12], ["More", 24],
    ]);
  });

  it.each([
    ["Sales", "chart"], ["Legal", "scales"], ["Engineering", "code"], ["development", "code"], ["Human resources", "people"],
    ["healthcare", "medical"], ["medical", "medical"], ["Retail", "bag"], ["E-commerce", "bag"], ["Education", "cap"],
    ["Search engine optimization", "seo"], ["AEO", "aeo"], ["Answer engine optimization", "aeo"],
    ["gtm", "gtm"], ["go-to-market", "gtm"], ["back-end", "backend"], ["FRONT END", "frontend"],
    ["Backend", "backend"], ["fp&a", "fpa"], ["UI", "ui"], ["DevOps", "devops"], ["RevOps", "rev-ops"],
    ["real estate", "building"], ["design palette", "palette"],
  ])("finds folder icons by team, industry or symbol for %s", (query, expected) => {
    expect(searchFolderIcons(query)[0]?.icons[0]?.[0]).toBe(expected);
  });

  it("starts in light mode and keeps the theme switch on a direct link", () => {
    const page = gallery("#design");
    expect(page).toMatch(/class="light [^"]*bg-background/);
    expect(page).not.toContain('style="--background:');
    expect(page).toContain('aria-label="Dark mode"');
    expect(page).not.toContain('data-slot="halftone-sea"');
  });

  it("uses the compact face for Automatic and the blue Auto tile in the gallery and app", () => {
    const page = gallery("#chat");
    expect(page).toMatch(/data-slot="otter-agent-icon"[^>]*><path[^>]+M10\.6 16H13\.4[^>]+><\/path><\/svg>Automatic/);
    expect(page).toMatch(/data-slot="agent-tile"[^>]*><svg [^>]*data-slot="otter-agent-icon"[^>]*width:76%;height:76%/);
    expect(page).toContain('fill-rule="evenodd" stroke="none"');
    expect(page).toContain(OTTER_AGENT_PATH);
    const original = renderToStaticMarkup(createElement(AgentTile));
    expect(original).toContain(OTTER_AGENT_PATH);
    expect(original).toContain('data-slot="otter-agent-icon"');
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
