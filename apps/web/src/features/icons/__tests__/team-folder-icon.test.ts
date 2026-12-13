import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { TeamFolderSquare } from "@/features/files/file-icon";
import { ActiveWorkspaceContext } from "@/lib/api/use-workspace";
import { IconPickerPanel } from "../icon-picker";
import { ICON_NAMES, iconColorCss } from "../icon-set";
import { ItemIcon } from "../item-icon";

const team = { name: "Studio", color: "orange", icon: "design" } as const;

describe("team folder icons", () => {
  it("draws the chosen icon at row size in its own color", () => {
    const html = renderToStaticMarkup(createElement(TeamFolderSquare, { team: { ...team, customIcon: "icon:heart:red" } }));
    expect(html).toContain('data-name="heart"');
    expect(html).toContain('width="16" height="16"');
    expect(html).toContain(`color:${iconColorCss("red")}`);
    expect(html).not.toContain("team-square");
  });

  it("uses the team's symbol by default and leaves plain color indicators alone", () => {
    const html = renderToStaticMarkup(createElement(TeamFolderSquare, { team, size: 48 }));
    expect(html).toContain('data-name="palette"');
    expect(html).toContain('width="48" height="48"');
    expect(html).toContain("light-dark(");
    expect(renderToStaticMarkup(createElement(TeamFolderSquare, { team, size: 12, plain: true }))).toContain('data-color="orange"');
  });

  it.each([
    ["support", "headset"],
    ["money", "bank"],
    ["legal", "scales"],
    ["data", "database"],
    ["code", "code"],
  ])("renders the assigned %s symbol without changing the saved icon", (icon, mark) => {
    const html = renderToStaticMarkup(createElement(TeamFolderSquare, { team: { ...team, icon } }));
    expect(html).toContain(`data-name="${mark}"`);
    expect(html).toContain('<path d="');
  });

  it("preserves native emoji and uploaded artwork", () => {
    const emoji = renderToStaticMarkup(createElement(TeamFolderSquare, { team: { ...team, customIcon: "🦦" } }));
    expect(emoji).toContain("🦦");
    expect(emoji).not.toContain("team-square");
    const workspace = { id: "w1", role: "member", slug: "studio", name: "Studio" } as const;
    const me = { user: { id: "a", name: "Alex", email: "alex@example.com", image: null }, workspaces: [workspace], activeWorkspaceId: workspace.id };
    const id = "5b0c2e77-1111-4a2b-8c3d-0123456789ab";
    const mark = createElement(TeamFolderSquare, { team: { ...team, customIcon: `upload:${id}` } });
    const image = renderToStaticMarkup(createElement(ActiveWorkspaceContext.Provider, { value: { workspace, me } }, mark));
    expect(image).toContain("<img");
    expect(image).toContain(`/workspaces/w1/icons/uploads/${id}`);
    expect(image).not.toContain("team-square");
  });

  it("shows the searchable catalog in folder pickers and the outline set on other items", () => {
    const props = { value: "icon:leaf:teal", onPick: () => {} };
    const picker = renderToStaticMarkup(createElement(IconPickerPanel, { ...props, folder: true }));
    expect(picker).toContain('type="search"');
    expect(picker.match(/data-slot="first-light-team-icon"/g)).toHaveLength(136);
    expect(picker).toContain('data-name="frontend"');
    for (const name of ICON_NAMES) expect(picker).toContain(`data-name="${name}"`);
    const standard = renderToStaticMarkup(createElement(IconPickerPanel, props));
    expect(standard).toContain('aria-label="leaf"');
    expect(standard).not.toContain("first-light-team-icon");
  });

  it("keeps the same selected mark in a folder row, a team header and the picker", () => {
    const icon = "icon:of-frontend:pink";
    const row = renderToStaticMarkup(createElement(ItemIcon, { icon, fallback: "fallback" }));
    const header = renderToStaticMarkup(createElement(TeamFolderSquare, { team: { ...team, customIcon: icon }, size: 48 }));
    for (const html of [row, header]) {
      expect(html).toContain('data-name="frontend"');
      expect(html).toContain(`color:${iconColorCss("pink")}`);
    }
    const picker = renderToStaticMarkup(createElement(IconPickerPanel, { value: icon, folder: true, onPick: () => {} }));
    expect(picker).toMatch(/aria-pressed="true"[^>]*><svg[^>]+data-name="frontend"/);
  });

  it("distinguishes a saved outline from the new folder drawing of the same symbol", () => {
    const render = (icon: string) => renderToStaticMarkup(createElement(ItemIcon, { icon, fallback: "fallback" }));
    expect(render("icon:rocket:blue")).not.toContain("first-light-team-icon");
    expect(render("icon:rocket:blue")).toContain("<svg");
    expect(render("icon:of-rocket:blue")).toContain('data-name="rocket"');
    expect(render("icon:of-made-up:blue")).toBe("fallback");
  });

  it("uses the same readable amber ink in the picker and row while preserving the swatch", () => {
    const value = "icon:leaf:amber";
    const row = renderToStaticMarkup(createElement(TeamFolderSquare, { team: { ...team, customIcon: value } }));
    const picker = renderToStaticMarkup(createElement(IconPickerPanel, { value, folder: true, onPick: () => {} }));
    const swatch = iconColorCss("amber");
    expect(picker).toContain(`background-color:${swatch}`);
    const ink = `color:light-dark(#A87008, ${swatch})`;
    expect(picker).toContain(ink);
    expect(row).toContain(ink);
  });
});
