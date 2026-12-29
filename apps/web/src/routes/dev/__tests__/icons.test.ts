import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { COLOR_ICON_NAMES } from "@otterflo/ui/lib/color-icons";
import { FILE_EXTENSIONS } from "@/features/files/file-icon-kind";
import { IconsGallery } from "../icons";

/** Each part of the page by its name, such as "Files, dark". */
const parts = new Map(
  renderToStaticMarkup(createElement(IconsGallery))
    .split('data-part="')
    .slice(1)
    .map((part) => [part.slice(0, part.indexOf('"')), part]),
);
const part = (name: string) => parts.get(name) ?? "";
const icons = (html: string) => [...html.matchAll(/data-slot="color-icon" data-name="([^"]+)"/g)].map((match) => match[1]);
const rows = (html: string) => html.match(/data-slot="tree-label"/g)?.length ?? 0;

describe.each(["light", "dark"])("the icons in %s", (mode) => {
  it("shows every drawing by its name", () => {
    const html = part(`Every icon, ${mode}`);
    expect([...new Set(icons(html))]).toEqual(COLOR_ICON_NAMES);
    for (const name of COLOR_ICON_NAMES) expect(html).toContain(`>${name}</span>`);
  });

  it("shows the left menu in its order, under the logo", () => {
    const html = part(`The left menu, ${mode}`);
    expect(icons(html)).toEqual(["home", "inbox", "chats", "tasks", "designs", "code", "apps", "routines", "history", "plugins"]);
    expect(html.indexOf('data-slot="otter-logo"')).toBeLessThan(html.indexOf('data-name="home"'));
  });

  it("shows the logo alone and with the name, and an agent of every sort", () => {
    const otter = part(`The otter, ${mode}`);
    expect(otter.match(/data-slot="otter-logo"/g)).toHaveLength(4);
    expect(otter.match(/data-slot="otter-lockup"/g)).toHaveLength(3);
    const agents = part(`Agents, ${mode}`).split("<li ").slice(1);
    expect(agents.map((row) => (row.includes('data-slot="otter-face"') ? "otter" : row.includes("<img") ? "logo" : icons(row)[0]))).toEqual(["otter", "logo", "agent", "otter", "agent"]);
  });

  it("puts every team folder's rows in a box of its own colors, with one selected", () => {
    const boxes = part(`Team folders, ${mode}`).split("data-team=").slice(1);
    // Ten a workspace knows by what they are, six by color, eight picked colors and an emoji.
    expect(boxes).toHaveLength(25);
    for (const box of boxes) {
      expect(box).toMatch(/style="--team-box:light-dark\(#[0-9A-F]{6}, #[0-9A-F]{6}\);--team-selected:light-dark\(#[0-9A-F]{6}, #[0-9A-F]{6}\)"/);
      expect(box.match(/ bg-\(--team-selected\)/g)).toHaveLength(1);
    }
  });

  it("shows each kind of file and each role in color, but for a task's status and what someone picked", () => {
    const files = part(`Files, ${mode}`);
    // Two of the kinds are roles.
    expect(icons(files)).toHaveLength(Object.keys(FILE_EXTENSIONS).length - 2);
    expect(rows(files)).toBe(icons(files).length);
    const roles = part(`Folders, work and places, ${mode}`);
    expect(icons(roles)).toHaveLength(rows(roles) - 3);
  });

  it("puts a mark, an outline, an emoji and a picture between colorful icons, in six sizes and in rows", () => {
    const picked = part(`Picked, ${mode}`);
    expect(icons(picked)).toHaveLength(7 * 5);
    expect(picked.match(/data-slot="first-light-team-icon"/g)).toHaveLength(7);
    expect(picked.match(/🚀/g)).toHaveLength(7);
    expect(picked.match(/<img src="data:image/g)).toHaveLength(7);
    expect(rows(picked)).toBe(9);
  });
});
