import { describe, expect, it } from "vitest";
import { tableTabId } from "@/features/sources/table-tab";
import { FilesStore } from "../files-store";
import { HOME_ID } from "../home/home-tab";
import {
  changesTabId,
  GUIDE_TAB_ID,
  isChangesTab,
  isGuideTab,
  isPageTab,
  isPullTab,
  pageTabContext,
  parseChangesTab,
  parsePullTab,
  pullPageAt,
  pullPageTab,
  pullTabId,
  tabStays,
  teamspaceOfTab,
  teamspaceTabId,
} from "../page-tabs";

/*
 * The Guide and a teamspace's page open as tabs in Home's workbench, so the chat stays beside
 * them (the founder, 2026-12-08). Their tab ids can't be node ids, which are UUIDs.
 */

const TEAM = "4f0e2a77-c1d1-4b2e-9a5b-6c7d8e9f0a1b";
const ROOT = "9a8b7c6d-5e4f-4a3b-8c2d-1e0f9a8b7c6d";
const teams = [{ id: TEAM, name: "Sales", rootId: ROOT }];

describe("page tabs", () => {
  it("names the Guide's tab and a teamspace's, and tells them from other tabs", () => {
    expect(isGuideTab(GUIDE_TAB_ID)).toBe(true);
    expect(teamspaceOfTab(teamspaceTabId(TEAM))).toBe(TEAM);
    expect(isPageTab(GUIDE_TAB_ID)).toBe(true);
    expect(isPageTab(teamspaceTabId(TEAM))).toBe(true);
    for (const other of [TEAM, HOME_ID, tableTabId(TEAM, "public.contacts"), "teamspace:", null, undefined]) {
      expect(isPageTab(other)).toBe(false);
      expect(teamspaceOfTab(other)).toBeNull();
    }
  });

  it("offers the teamspace's folder to the chat beside its tab, and nothing beside the Guide", () => {
    expect(pageTabContext(teamspaceTabId(TEAM), teams)).toEqual({ nodeId: ROOT, name: "Sales", path: "/Sales" });
    expect(pageTabContext(GUIDE_TAB_ID, teams)).toBeNull();
    // Before the teams load, or a teamspace the person left: nothing yet.
    expect(pageTabContext(teamspaceTabId(TEAM), [])).toBeNull();
    expect(pageTabContext(TEAM, teams)).toBeNull();
  });

  it("keeps the Guide's and a teamspace's tabs when the tree prunes what is gone", () => {
    const store = new FilesStore("ws-page-tabs");
    const file = "1b77c0de-0000-4000-8000-000000000001";
    const gone = "1b77c0de-0000-4000-8000-000000000002";
    for (const id of [GUIDE_TAB_ID, file, teamspaceTabId(TEAM), gone]) store.openFile(id);
    store.prune((id) => tabStays(id, (each) => each === file));
    expect(store.getSnapshot().tabs.tabs).toEqual([GUIDE_TAB_ID, file, teamspaceTabId(TEAM)]);
    // The map's old tab goes: the Guide replaced it.
    expect(tabStays("map:workspace", () => false)).toBe(false);
  });
});

describe("a turn's changes and a pull request's tabs", () => {
  const RUN = "6f1c0d2e-3a4b-4c5d-8e6f-7a8b9c0d1e2f";
  const MOUNT = "1b77c0de-0000-4000-8000-0000000000aa";
  const MOUNT_HEX = "1b77c0de0000400080000000000000aa";

  it("names a turn's changes in a repo and reads the ids back; anything else is none", () => {
    const id = changesTabId(RUN, 3, MOUNT);
    expect(isChangesTab(id)).toBe(true);
    expect(parseChangesTab(id)).toEqual({ runId: RUN, turn: 3, mountId: MOUNT });
    for (const other of [`changes:${RUN}:0:${MOUNT}`, `changes:${RUN}:x:${MOUNT}`, `changes:${RUN}:3`, `changes:${RUN}:3:${MOUNT}:more`, MOUNT, null]) {
      expect(parseChangesTab(other)).toBeNull();
    }
    expect(isPageTab(id)).toBe(false);
  });

  it("names a pull request's page and reads its mount and number back", () => {
    const id = pullTabId(MOUNT, 318);
    expect(isPullTab(id)).toBe(true);
    expect(parsePullTab(id)).toEqual({ mountId: MOUNT, number: 318 });
    for (const other of [`pull:${MOUNT}:0`, `pull:${MOUNT}:31a`, `pull:${MOUNT}`, `pull::318`, changesTabId(RUN, 1, MOUNT)]) {
      expect(parsePullTab(other)).toBeNull();
    }
    expect([undefined, "files", "checks", "commits", "reviews"].map(pullPageTab)).toEqual(["conversation", "files", "checks", "commits", null]);
  });

  it("shows the tab and file a pull request's own address names, and Conversation for any other address", () => {
    const pull = { mountId: MOUNT, number: 318 };
    expect(pullPageAt(pull, { repo: `acme-api-${MOUNT_HEX}`, number: "318", pullTab: "files", path: "src/app.ts" })).toEqual({ tab: "files", path: "src/app.ts" });
    expect(pullPageAt(pull, { repo: MOUNT_HEX, number: "318" })).toEqual({ tab: "conversation", path: null });
    expect(pullPageAt(pull, { repo: `acme-api-${MOUNT_HEX}`, number: "319", pullTab: "files" })).toEqual({ tab: "conversation", path: null });
    expect(pullPageAt(pull, {})).toEqual({ tab: "conversation", path: null });
  });

  it("keeps them when the tree prunes while they are built (development)", () => {
    expect(tabStays(changesTabId(RUN, 1, MOUNT), () => false)).toBe(true);
    expect(tabStays(pullTabId(MOUNT, 318), () => false)).toBe(true);
  });
});
