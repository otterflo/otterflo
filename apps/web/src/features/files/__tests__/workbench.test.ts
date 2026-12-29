import { describe, expect, it } from "vitest";
import { at, pathIn } from "@/lib/links";
import { emptyTree, loadTree } from "@/lib/tree/tree-state";
import { MAP_TAB_ID } from "@/features/workspace-map/map-tab";
import { tableTabId } from "@/features/sources/table-tab";
import { fullTree, node } from "@/test/fixtures";
import { GUIDE_TAB_ID, teamspaceTabId } from "../page-tabs";
import { filesParams, linkedTab, namesSomething, opensAt, showsTarget, tabTarget } from "../tab-address";
import { validateFilesSearch } from "../workbench";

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

  it("may name a version of a file, to open its History there", () => {
    expect(validateFilesSearch({ version: 17 }).version).toBe(17);
    expect(validateFilesSearch({ version: "17" }).version).toBe(17);
    for (const none of [undefined, "", "latest", 0, -3, 1.5, null]) expect(validateFilesSearch({ version: none }).version).toBeUndefined();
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
});

describe("what an address opens", () => {
  const uuid = (n: number) => `4f0e2a77-c1d1-4b2e-9a5b-${String(n).padStart(12, "0")}`;
  const link = (name: string, id: string) => ({ file: `${name}-${id.replaceAll("-", "")}` });
  const [ROOT, FILE, FOLDER, REPO, DESIGN, SKILL, BRAND] = [1, 2, 3, 4, 5, 6, 7].map(uuid) as [string, string, string, string, string, string, string];
  const inside = (id: string, name: string, parentId: string | null, more = {}) =>
    node({ id, name, parentId, rootId: ROOT, path: name, kind: "folder", mediaType: null, ...more });
  const file = (id: string, name: string, parentId: string) => inside(id, name, parentId, { kind: "file", mediaType: "text/plain" });
  const tree = loadTree(
    emptyTree,
    fullTree([
      inside(ROOT, "Marketing", null),
      file(FILE, "plan.md", ROOT),
      inside(FOLDER, "Campaigns", ROOT),
      inside(REPO, "site", ROOT),
      inside(DESIGN, "Homepage", ROOT),
      file(uuid(50), "design.json", DESIGN),
      inside(SKILL, "Write a post", ROOT),
      file(uuid(60), "SKILL.md", SKILL),
      inside(BRAND, "brand", ROOT),
      file(uuid(70), "tokens.json", BRAND),
    ]),
  );
  const isRepo = (folder: { id: string }) => folder.id === REPO;

  it("is a file, a design, a skill, a brand kit or a repo in a tab, and a plain folder in the tree", () => {
    for (const id of [FILE, DESIGN, SKILL, BRAND, REPO]) expect(opensAt(link("x", id), tree, isRepo)).toEqual({ tab: id });
    expect(opensAt(link("campaigns", FOLDER), tree, isRepo)).toEqual({ folder: FOLDER });
    // By the id alone, whatever the name says now.
    expect(opensAt({ file: FILE }, tree, isRepo)).toEqual({ tab: FILE });
  });

  it("is nothing at all, and says no more, for what was deleted, isn't for this person, is elsewhere or never was", () => {
    for (const address of [link("plan", uuid(99)), { file: "plan" }, { file: "" }, { teamspace: "sales" }, { source: "crm", table: "public.deals" }])
      expect(opensAt(address, tree, isRepo)).toBeNull();
  });

  it("isn't known before the files are there, nor for a folder before the repos are", () => {
    expect(opensAt(link("plan", FILE), emptyTree, isRepo)).toBeUndefined();
    expect(opensAt(link("gone", uuid(99)), emptyTree, isRepo)).toBeUndefined();
    expect(opensAt(link("site", REPO), tree, null)).toBeUndefined();
    // What the tree knows by itself doesn't wait for them.
    expect(opensAt(link("plan", FILE), tree, null)).toEqual({ tab: FILE });
    expect(opensAt(link("gone", uuid(99)), tree, null)).toBeNull();
  });

  it("leaves a table, the Guide and a team folder's page to say it themselves", () => {
    expect(opensAt({ source: `crm-${HEX}`, table: "public.deals" }, emptyTree, null)).toEqual({ tab: tableTabId(ID, "public.deals") });
    expect(opensAt({ teamspace: `sales-${HEX}` }, tree, isRepo)).toEqual({ tab: teamspaceTabId(ID) });
    expect(opensAt({ guide: true }, tree, isRepo)).toEqual({ tab: GUIDE_TAB_ID });
  });

  it("tells Home's own address from one that names something", () => {
    expect(namesSomething({})).toBe(false);
    for (const params of [{ file: "x" }, { teamspace: "x" }, { source: "x", table: "y" }, { guide: true }]) expect(namesSomething(params)).toBe(true);
  });
});
