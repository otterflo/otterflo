import { describe, expect, it } from "vitest";
import { at, pathIn } from "@/lib/links";
import { MAP_TAB_ID } from "@/features/workspace-map/map-tab";
import { linkedTab, showsTarget, tabTarget } from "../workbench";

/*
 * The Files workbench's address follows the tab in view (contracts/web-addresses.md). A design's
 * tab shows its preview and has no address of its own: its address opens it in Design
 * (contracts/design.md, "Where a design opens").
 */

const ID = "4f0e2a77-c1d1-4b2e-9a5b-6c7d8e9f0a1b";
const HEX = "4f0e2a77c1d14b2e9a5b6c7d8e9f0a1b";
const names = { file: () => "Launch plan.md", source: () => "Larkspur" };

describe("the workbench's address", () => {
  it("is a file's own address while its tab is in view", () => {
    expect(pathIn("acme", tabTarget(ID, names))).toBe(`/w/acme/files/launch-plan-${HEX}`);
    expect(pathIn("acme", tabTarget(ID, { ...names, design: () => false }))).toBe(`/w/acme/files/launch-plan-${HEX}`);
  });

  it("is a design's preview address while its preview is in view, and its file address opens Design instead", () => {
    const preview = tabTarget(ID, { file: () => "Social posts", source: names.source, design: (id) => id === ID });
    expect(pathIn("acme", preview)).toBe(`/w/acme/files/social-posts-${HEX}/preview`);
    expect(tabTarget(null, names)).toEqual(at.home());
    expect(tabTarget(MAP_TAB_ID, names)).toEqual(at.map());
  });

  it("knows when the address already shows the tab, so it isn't replaced again", () => {
    const preview = tabTarget(ID, { file: () => "Social posts", source: names.source, design: () => true });
    expect(showsTarget({ file: `social-posts-${HEX}`, preview: true }, preview)).toBe(true);
    // The design's bare file address isn't its preview's: it is on its way to Design.
    expect(showsTarget({ file: `social-posts-${HEX}` }, preview)).toBe(false);
    // A file's address never ends in /preview.
    expect(showsTarget({ file: `launch-plan-${HEX}`, preview: true }, tabTarget(ID, names))).toBe(false);
    expect(showsTarget({ file: `launch-plan-${HEX}` }, tabTarget(ID, names))).toBe(true);
    expect(showsTarget({}, at.home())).toBe(true);
  });

  it("reads which tab a link opens from its address", () => {
    expect(linkedTab({ file: `social-posts-${HEX}` })).toBe(ID);
    expect(linkedTab({ map: true })).toBe(MAP_TAB_ID);
    expect(linkedTab({})).toBeUndefined();
  });
});
