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

/** The activity bar as the shell draws it with `activeId` open. */
function bar(activeId: string | null) {
  return renderToStaticMarkup(createElement(ActivityBar, { activities, activeId, onToggleSidePanel: () => undefined }));
}

/** What comes before the first activity item: the rows above the items. */
const head = (markup: string) => markup.slice(0, markup.indexOf("<a "));

const ids = [...activityBarOrder(activities).top.map((activity) => activity.id), null];

afterEach(() => {
  desktop.value = false;
  vi.unstubAllGlobals();
});

describe("the activity bar's top row (the founder, 2026-12-13)", () => {
  it("never holds the side panel's button: the panel's header or the pane beside the bar does", () => {
    for (const id of ids) {
      expect(bar(id)).not.toContain("side panel");
      expect(head(bar(id))).not.toContain('data-slot="side-panel-toggle"');
    }
  });

  it.each([
    ["a browser", false, "Win32"],
    ["Windows", true, "Win32"],
    ["Linux", true, "Linux x86_64"],
  ])("shows the Otterflo face in %s, on every screen", (_, inApp, platform) => {
    desktop.value = inApp;
    vi.stubGlobal("navigator", { platform, userAgent: platform });
    for (const id of ids) {
      const top = head(bar(id));
      expect(top).toContain('data-slot="otter-mark"');
      expect(top).toContain('data-cut="full"');
    }
  });

  it("leaves the traffic lights' row empty in the Mac app", () => {
    desktop.value = true;
    vi.stubGlobal("navigator", { platform: "MacIntel", userAgent: "Macintosh" });
    const top = head(bar(ids[0]!));
    expect(top).toContain("h-10 w-full shrink-0 border-b border-border");
    expect(top).not.toContain('data-slot="otter-mark"');
  });

  it("puts every item at the same height on every screen", () => {
    const heads = new Set(ids.map((id) => head(bar(id)).replace(/aria-label="[^"]*"/g, "").replace(/<svg[\s\S]*<\/svg>/g, "")));
    const shapes = new Set([...heads].map((markup) => (markup.match(/<div[^>]*>/g) ?? []).map((tag) => tag.replace(/ (aria|data-active)[^ >]*/g, "")).join("")));
    expect([...shapes]).toHaveLength(1);
  });
});

describe("the activity bar's edge", () => {
  const nav = (markup: string) => markup.match(/<nav[^>]*>/)?.[0] ?? "";

  it.each([
    ["a browser", false, "Win32"],
    ["the Mac app", true, "MacIntel"],
  ])("starts below the top row in %s, which continues the panes' header line", (_, inApp, platform) => {
    desktop.value = inApp;
    vi.stubGlobal("navigator", { platform, userAgent: platform });
    const tag = nav(bar(null));
    expect(tag).not.toContain("border-r");
    expect(tag).toContain("after:top-10");
  });
});
