import { createElement, type ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

vi.mock("@tanstack/react-router", async (original) => ({
  ...(await original<typeof import("@tanstack/react-router")>()),
  Link: ({ className, children }: { className?: string; children: ReactNode }) => createElement("a", { href: "#", className }, children),
}));

// The app's own registry brings every screen with it: imported with the file, so loading it never
// counts against a test's time limit.
const registry = await import("../registry");
// Badges read the workspace's live data; they sit over an icon and never move it, so they're left out.
const activities = registry.activities.map((activity) => ({ ...activity, useBadge: undefined }));
const { activityBarOrder } = await import("../activity");
const { ActivityBar } = await import("../activity-bar");

/** The activity bar as the shell draws it with `activeId` open: its side panel's button when it has one. */
function bar(activeId: string | null) {
  const active = activities.find((activity) => activity.id === activeId);
  const sidePanel = active?.sidePanel
    ? { id: "side", label: "Side panel", place: "side" as const, open: true, toggle: () => undefined, shortcut: "mod+b" }
    : null;
  return renderToStaticMarkup(createElement(ActivityBar, { activities, activeId, onToggleSidePanel: () => undefined, sidePanel }));
}

/** What comes before the first activity item: the slots above the items. */
const head = (markup: string) => markup.slice(0, markup.indexOf("<a "));

describe("the activity bar's side panel button", () => {
  const ids = [...activityBarOrder(activities).top.map((activity) => activity.id), null];

  it.each(ids)("keeps its slot above the items on every screen (%s open)", (id) => {
    const markup = bar(id);
    expect(head(markup)).toContain('data-slot="side-panel-toggle"');
  });

  it("puts every item at the same height on every screen", () => {
    const heads = new Set(ids.map((id) => head(bar(id)).replace(/aria-label="[^"]*"/g, "").replace(/<svg[\s\S]*<\/svg>/g, "")));
    // Only the button's state differs (a working toggle or the muted one); the rows above the items are the same.
    const shapes = new Set([...heads].map((markup) => (markup.match(/<div[^>]*>/g) ?? []).map((tag) => tag.replace(/ (aria|data-active)[^ >]*/g, "")).join("")));
    expect(shapes.size).toBe(1);
  });

  it("is muted, saying so, where the screen has no side panel", () => {
    const withPanel = activities.find((activity) => activity.sidePanel)!;
    const without = activities.find((activity) => !activity.sidePanel && (activity.placement ?? "shell") === "shell")!;
    expect(bar(withPanel.id)).toContain('aria-label="Hide side panel"');
    expect(bar(without.id)).toContain('aria-label="No side panel here"');
    expect(bar(without.id)).toContain('aria-disabled="true"');
    expect(bar(null)).toContain('aria-label="No side panel here"');
  });
});
