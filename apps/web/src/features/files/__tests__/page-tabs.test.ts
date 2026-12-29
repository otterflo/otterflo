import { describe, expect, it } from "vitest";
import { tableTabId } from "@/features/sources/table-tab";
import { FilesStore } from "../files-store";
import { HOME_ID } from "../home/home-tab";
import { GUIDE_TAB_ID, isGuideTab, isPageTab, pageTabContext, tabStays, teamspaceOfTab, teamspaceTabId } from "../page-tabs";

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

describe("the tabs code changes had", () => {
  it("go when the tree prunes: their pages are in Code", () => {
    for (const old of ["changes:6f1c0d2e-3a4b-4c5d-8e6f-7a8b9c0d1e2f:3:1b77c0de-0000-4000-8000-0000000000aa", "pull:1b77c0de-0000-4000-8000-0000000000aa:318"]) {
      expect(tabStays(old, () => false)).toBe(false);
      expect(isPageTab(old)).toBe(false);
    }
  });
});
