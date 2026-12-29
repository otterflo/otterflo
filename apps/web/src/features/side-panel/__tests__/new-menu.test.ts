import { describe, expect, it } from "vitest";
import { emptyTree, loadTree } from "@/lib/tree/tree-state";
import { fullTree, node } from "@/test/fixtures";
import { newThingsFolder } from "../new-menu";

/* Where "+ New" on Home makes things, when nobody named a folder. */

/** A private root's id is a version-8 UUID. */
const PRIVATE = "0b9c6c1e-0000-8000-8000-0000000000a1";
const root = (id: string, name: string) => node({ id, name, kind: "folder", rootId: id });
const TEAMS = new Map([
  ["sales", { isGeneral: false }],
  ["general", { isGeneral: true }],
]);

describe("where new things go", () => {
  it("is the person's Private folder", () => {
    expect(newThingsFolder(loadTree(emptyTree, fullTree([root("general", "General"), root(PRIVATE, "Private")])), TEAMS)).toBe(PRIVATE);
  });

  it("is General for someone without one, never another team's folder", () => {
    expect(newThingsFolder(loadTree(emptyTree, fullTree([root("sales", "Sales"), root("general", "General")])), TEAMS)).toBe("general");
    expect(newThingsFolder(loadTree(emptyTree, fullTree([root("sales", "Sales")])), TEAMS)).toBeNull();
  });

  it("is nowhere while the files aren't read", () => {
    expect(newThingsFolder(emptyTree, TEAMS)).toBeNull();
  });
});
