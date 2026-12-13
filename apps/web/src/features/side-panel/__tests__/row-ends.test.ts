import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { SidebarMenuSkeleton } from "@otterflo/ui/components/sidebar";
import { TreeRow } from "@otterflo/ui/components/tree";
import type { Chat } from "@/lib/api/types";
import { ChatRow } from "../chat-row";

/** The classes on the first tag matching `pattern`. */
function classesOf(markup: string, pattern: RegExp): string[] {
  const tag = pattern.exec(markup)?.[0] ?? "";
  return /class="([^"]*)"/.exec(tag)?.[1]?.split(/\s+/) ?? [];
}

/** The right padding class of a row: where its trailing meta ends. */
const endPadding = (classes: string[]) => classes.filter((name) => /^pr-/.test(name));

const chat = { id: "c-1", title: "Weekly client report", updatedAt: new Date().toISOString(), activeRun: null } as unknown as Chat;

describe("the side panel's rows end their meta at one right edge", () => {
  it("chat rows (with their time) and tree rows (Favorites, Shared with you, the tree) pad their right end alike", () => {
    const chatRow = classesOf(renderToStaticMarkup(createElement(ChatRow, { chat, selected: false, onOpen: () => undefined })), /<button[^>]*>/);
    const treeRow = classesOf(
      renderToStaticMarkup(createElement(TreeRow, { trailing: createElement("span", null, "Hearth & Co.") }, "Holiday drop")),
      /<div[^>]*data-slot="tree-row"[^>]*>|<div[^>]*role="treeitem"[^>]*>/,
    );
    expect(endPadding(chatRow)).toEqual(endPadding(treeRow));
    expect(endPadding(treeRow)).toEqual(["pr-1.5"]);
  });

  it("keeps the file, chat and loading rows aligned, with more room on touchscreens", () => {
    const rows = [
      createElement(TreeRow, { icon: "◆" }, "Roadmap"),
      createElement(ChatRow, { chat, selected: true, onOpen: () => {} }),
      createElement(SidebarMenuSkeleton, { showIcon: true }),
    ];
    for (const row of rows) {
      const html = renderToStaticMarkup(row);
      expect(html).toContain("h-[26px]");
      expect(html).toContain("pointer-coarse:h-11");
    }
  });

  it("puts nothing after the trailing meta: no empty slot", () => {
    const markup = renderToStaticMarkup(createElement(TreeRow, { trailing: createElement("span", null, "Hearth & Co.") }, "Holiday drop"));
    expect(markup.trimEnd().endsWith("Hearth &amp; Co.</span></span></span></div>")).toBe(true);
    expect(renderToStaticMarkup(createElement(TreeRow, null, "Holiday drop"))).not.toContain('data-slot="tree-end"');
  });

  it("lays hover actions over the meta, taking no room, and fades the meta under them", () => {
    const markup = renderToStaticMarkup(
      createElement(TreeRow, { trailing: createElement("span", null, "Fernway"), actions: createElement("button", { type: "button" }, "···") }, "Launch plan.md"),
    );
    const actions = classesOf(markup, /<span[^>]*data-slot="tree-actions"[^>]*>/);
    expect(actions).toEqual(expect.arrayContaining(["absolute", "right-0", "opacity-0"]));
    expect(classesOf(markup, /<span[^>]*data-slot="tree-trailing"[^>]*>/)).toContain("group-hover/tree-row:opacity-0");
  });
});
