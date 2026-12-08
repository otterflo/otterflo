import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { syncLabel, syncState, SyncStatusView } from "../status-items";
import { workspaceMenuPosition } from "../workspace-menu-trigger";

const quiet = { failed: [], running: 0 };
const ready = { status: "ready", feed: "live" };

describe("the sync status in the side panel's footer", () => {
  it("says nothing while every file is synced", () => {
    expect(syncState(ready, quiet)).toBeNull();
    expect(renderToStaticMarkup(createElement(SyncStatusView, { state: null }))).toBe("");
  });

  it("speaks up while files sync, fail, load or the feed is away, failures first", () => {
    expect(syncState(ready, { failed: [{}, {}], running: 3 })).toEqual({ kind: "failed", count: 2 });
    expect(syncState(ready, { failed: [], running: 1 })).toEqual({ kind: "syncing", count: 1 });
    expect(syncState({ status: "error" }, quiet)).toEqual({ kind: "unreachable" });
    expect(syncState({ status: "loading" }, quiet)).toEqual({ kind: "loading" });
    expect(syncState({ status: "ready", feed: "connecting" }, quiet)).toEqual({ kind: "loading" });
    expect(syncState({ status: "ready", feed: "reconnecting" }, quiet)).toEqual({ kind: "offline" });
  });

  it("puts its words in the icon's name and tooltip", () => {
    expect(syncLabel({ kind: "failed", count: 1 })).toBe("1 file didn't sync. Try again");
    expect(syncLabel({ kind: "syncing", count: 4 })).toBe("Syncing 4 files");
    expect(syncLabel({ kind: "offline" })).toBe("Offline, reconnecting");
    const markup = renderToStaticMarkup(createElement(SyncStatusView, { state: { kind: "offline" } }));
    expect(markup).toContain('aria-label="Offline, reconnecting"');
    expect(markup).not.toContain("All files synced");
  });
});

describe("the workspace menu", () => {
  it("opens upward from the side panel's footer, and to the right of the activity bar's square", () => {
    expect(workspaceMenuPosition("footer")).toMatchObject({ side: "top", align: "start" });
    expect(workspaceMenuPosition("bar")).toMatchObject({ side: "right", align: "end" });
  });
});
