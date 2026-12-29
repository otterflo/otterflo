import { createElement, type ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { settingsEntry, settingsFor } from "../settings-nav";

const groups = settingsFor({ manages: true, serverAdmin: false, server: "hosted", machines: false, computer: null });

vi.mock("@tanstack/react-router", async (original) => ({
  ...(await original<typeof import("@tanstack/react-router")>()),
  Link: ({ className, children }: { className?: string; children: ReactNode }) => createElement("a", { href: "#", className }, children),
  Outlet: () => createElement("p", null, "The page"),
}));
vi.mock("../use-settings-nav", () => ({
  useSettingsGroups: () => groups,
  useOpenSettings: () => ({ path: "members", entry: settingsEntry("members", groups) }),
}));

const { PaneEdgesProvider, SidePanelControlContext } = await import("@/shell/window-chrome");
const { SettingsMain } = await import("../settings-main");

/** The page's top row, with the side panel open or hidden and the page at the window's left edge or beside a chat there. */
function row(panel: { open: boolean; covered?: boolean }, atLeftEdge: boolean) {
  const control = { id: "side", label: "Side panel", place: "side" as const, toggle: () => undefined, ...panel };
  const page = createElement(PaneEdgesProvider, { left: atLeftEdge, right: true, children: createElement(SettingsMain) });
  const html = renderToStaticMarkup(createElement(SidePanelControlContext, { value: control }, page));
  expect(html).toContain("The page");
  return html;
}

describe("the top row of Settings", () => {
  it("says nothing while the side panel does", () => {
    expect(row({ open: true }, false)).not.toMatch(/>Settings<|>Members</);
  });

  it("has the list of pages and the open one while the side panel is hidden, with a chat at its left too", () => {
    for (const atLeftEdge of [true, false]) {
      const html = row({ open: false }, atLeftEdge);
      expect(html).toMatch(/<button[^>]*aria-haspopup="menu"[^>]*>(?:(?!<\/button>).)*Settings/);
      expect(html).toContain("Members");
    }
  });

  it("keeps them under a side panel that lies over the page", () => {
    expect(row({ open: false, covered: true }, true)).toContain("Members");
  });
});
