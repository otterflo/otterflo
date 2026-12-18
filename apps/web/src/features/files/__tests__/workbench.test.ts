import { describe, expect, it } from "vitest";
import { at, pathIn } from "@/lib/links";
import { MAP_TAB_ID } from "@/features/workspace-map/map-tab";
import { changesTabId, GUIDE_TAB_ID, pullTabId, teamspaceTabId } from "../page-tabs";
import { filesParams, linkedTab, showsTarget, tabTarget } from "../workbench";

/*
 * The Files workbench's address follows the tab in view (contracts/web-addresses.md). A design's
 * tab opens its editor here, at its own file address (contracts/design.md, "Where a design
 * opens"); its old preview address opens it too, and gives way to that address.
 */

const ID = "4f0e2a77-c1d1-4b2e-9a5b-6c7d8e9f0a1b";
const HEX = "4f0e2a77c1d14b2e9a5b6c7d8e9f0a1b";
const names = { file: () => "Launch plan.md", source: () => "Larkspur" };

describe("the workbench's address", () => {
  it("is a file's own address while its tab is in view", () => {
    expect(pathIn("acme", tabTarget(ID, names))).toBe(`/w/acme/files/launch-plan-${HEX}`);
  });

  it("is a design's file address while its editor is in view: Files shows it, never Design", () => {
    expect(pathIn("acme", tabTarget(ID, { file: () => "Social posts", source: names.source }))).toBe(`/w/acme/files/social-posts-${HEX}`);
    expect(tabTarget(null, names)).toEqual(at.home());
    // A map tab kept from before the map became the Guide has no address: the workspace's home.
    expect(tabTarget(MAP_TAB_ID, names)).toEqual(at.home());
  });

  it("knows when the address already shows the tab, so it isn't replaced again", () => {
    const design = tabTarget(ID, { file: () => "Social posts", source: names.source });
    expect(showsTarget({ file: `social-posts-${HEX}` }, design)).toBe(true);
    // A design's old preview address (2026-12-06) gives way to its file address.
    expect(showsTarget({ file: `social-posts-${HEX}`, preview: true }, design)).toBe(false);
    expect(showsTarget({ file: `launch-plan-${HEX}`, preview: true }, tabTarget(ID, names))).toBe(false);
    expect(showsTarget({ file: `launch-plan-${HEX}` }, tabTarget(ID, names))).toBe(true);
    expect(showsTarget({}, at.home())).toBe(true);
  });

  it("reads which tab a link opens from its address, the old preview address too", () => {
    expect(linkedTab({ file: `social-posts-${HEX}` })).toBe(ID);
    expect(linkedTab({ file: `social-posts-${HEX}`, preview: true })).toBe(ID);
    expect(linkedTab({})).toBeUndefined();
  });

  it("opens the Guide and a teamspace's page as tabs from their addresses, so old links still work", () => {
    expect(linkedTab(filesParams({}, "/guide"))).toBe(GUIDE_TAB_ID);
    expect(linkedTab(filesParams({ teamspace: `sales-${HEX}` }, `/teamspaces/sales-${HEX}`))).toBe(teamspaceTabId(ID));
    // An address with only the id (a renamed teamspace's old link) opens the same tab.
    expect(linkedTab({ teamspace: HEX })).toBe(teamspaceTabId(ID));
    expect(linkedTab({ teamspace: "sales" })).toBeUndefined();
    expect(filesParams({}, "/")).toEqual({});
    expect(filesParams({ file: `social-posts-${HEX}` }, `/files/social-posts-${HEX}/preview`)).toEqual({ file: `social-posts-${HEX}`, preview: true });
  });

  it("gives a page's tab its page's address, with the teamspace's name as the reader sees it now", () => {
    expect(pathIn("acme", tabTarget(GUIDE_TAB_ID, names))).toBe("/w/acme/guide");
    const team = (id: string) => (id === ID ? "Sales" : undefined);
    expect(pathIn("acme", tabTarget(teamspaceTabId(ID), { ...names, team }))).toBe(`/w/acme/teamspaces/sales-${HEX}`);
    // Before the teams load: the id alone, which still opens it.
    expect(pathIn("acme", tabTarget(teamspaceTabId(ID), names))).toBe(`/w/acme/teamspaces/${HEX}`);
  });

  it("knows when the address already shows a page's tab, and that Home's doesn't", () => {
    const guide = tabTarget(GUIDE_TAB_ID, names);
    expect(showsTarget({ guide: true }, guide)).toBe(true);
    expect(showsTarget({}, guide)).toBe(false);
    expect(showsTarget({ guide: true }, at.home())).toBe(false);
    const sales = tabTarget(teamspaceTabId(ID), { ...names, team: () => "Sales" });
    expect(showsTarget({ teamspace: `sales-${HEX}` }, sales)).toBe(true);
    // A renamed teamspace's address catches up with its name.
    expect(showsTarget({ teamspace: `sales-team-${HEX}` }, sales)).toBe(false);
    expect(showsTarget({ teamspace: `sales-${HEX}` }, at.home())).toBe(false);
    expect(showsTarget({ teamspace: `sales-${HEX}` }, guide)).toBe(false);
  });

  it("opens a pull request's tab from its address, whichever of its tabs it shows, and gives the tab that address back", () => {
    const pull = pullTabId(ID, 318);
    expect(linkedTab({ repo: `acme-api-${HEX}`, number: "318" })).toBe(pull);
    expect(linkedTab({ repo: HEX, number: "318", pullTab: "files" })).toBe(pull);
    expect(linkedTab({ repo: `acme-api-${HEX}`, number: "0" })).toBeUndefined();
    expect(linkedTab({ repo: "acme-api", number: "318" })).toBeUndefined();
    const repo = (id: string) => (id === ID ? "acme/api" : undefined);
    expect(pathIn("acme", tabTarget(pull, { ...names, repo }))).toBe(`/w/acme/repos/acme-api-${HEX}/pulls/318`);
    // Before the repos load: the id alone, which still opens it.
    expect(pathIn("acme", tabTarget(pull, names))).toBe(`/w/acme/repos/${HEX}/pulls/318`);
    expect(pathIn("acme", at.pull({ id: ID, repo: "acme/api" }, 318, "files"))).toBe(`/w/acme/repos/acme-api-${HEX}/pulls/318/files`);
  });

  it("keeps a pull request's address while it shows another of its tabs, or the repo's name arrives", () => {
    const target = tabTarget(pullTabId(ID, 318), { ...names, repo: () => "acme/api" });
    expect(showsTarget({ repo: `acme-api-${HEX}`, number: "318", pullTab: "files" }, target)).toBe(true);
    expect(showsTarget({ repo: HEX, number: "318" }, target)).toBe(true);
    expect(showsTarget({ repo: `acme-api-${HEX}`, number: "319" }, target)).toBe(false);
    expect(showsTarget({ repo: `acme-api-${HEX}`, number: "318" }, at.home())).toBe(false);
  });

  it("gives a turn's changes Home's address: it has none of its own", () => {
    expect(tabTarget(changesTabId(ID, 2, ID), names)).toEqual(at.home());
  });
});
