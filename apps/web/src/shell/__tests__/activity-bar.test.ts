import { createElement, type ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("@tanstack/react-router", async (original) => ({
  ...(await original<typeof import("@tanstack/react-router")>()),
  Link: ({ className, children }: { className?: string; children: ReactNode }) => createElement("a", { href: "#", className }, children),
}));

// In the Otterflo app or a browser tab (./window-chrome.tsx reads it with the platform).
const desktop = vi.hoisted(() => ({ value: false }));
vi.mock("@/features/desktop/bridge", async (original) => ({
  ...(await original<typeof import("@/features/desktop/bridge")>()),
  isDesktop: () => desktop.value,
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
    // Only the button's state differs (shown, or no button outside an activity); the rows above the items are the same.
    const shapes = new Set([...heads].map((markup) => (markup.match(/<div[^>]*>/g) ?? []).map((tag) => tag.replace(/ (aria|data-active)[^ >]*/g, "")).join("")));
    expect(shapes.size).toBe(1);
  });

  it("is on every activity in the bar, since each has a side panel; outside any, its slot is empty", () => {
    const inBar = activities.filter((activity) => (activity.placement ?? "shell") === "shell");
    expect(inBar.filter((activity) => !activity.sidePanel).map((activity) => activity.id)).toEqual([]);
    for (const activity of inBar) expect(bar(activity.id)).toContain('aria-label="Hide side panel"');
    expect(head(bar(null))).toContain('data-slot="side-panel-toggle"');
    expect(bar(null)).not.toContain("side panel");
  });
});

describe("the activity bar's edge", () => {
  const nav = (markup: string) => markup.match(/<nav[^>]*>/)?.[0] ?? "";

  afterEach(() => {
    desktop.value = false;
    vi.unstubAllGlobals();
  });

  it("runs the bar's full height in a browser", () => {
    expect(nav(bar(null))).toContain("border-r");
  });

  it("starts below the traffic lights' row in the Mac app, so no line runs under the buttons", () => {
    desktop.value = true;
    vi.stubGlobal("navigator", { platform: "MacIntel", userAgent: "Macintosh" });
    const tag = nav(bar(null));
    expect(tag).not.toContain("border-r");
    expect(tag).toContain("after:top-10");
  });
});
