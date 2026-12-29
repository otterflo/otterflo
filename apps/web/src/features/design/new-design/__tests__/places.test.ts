import { describe, expect, it } from "vitest";
import type { Team } from "@/lib/api/types";
import { emptyTree, loadTree } from "@/lib/tree/tree-state";
import { fullTree, node } from "@/test/fixtures";
import { placesForNew } from "../places";

/** A private root's id is a version-8 UUID. */
const PRIVATE = "4f0e2c1a-7b3d-8c5e-8f6a-9b0c1d2e3f4a";
const tree = loadTree(
  emptyTree,
  fullTree([
    node({ id: PRIVATE, name: "Private", kind: "folder" }),
    node({ id: "g", name: "General", kind: "folder" }),
    node({ id: "m", name: "Marketing", kind: "folder" }),
    node({ id: "launch", name: "Spring launch", kind: "folder", parentId: "m", rootId: "m", path: "/Marketing/Spring launch" }),
  ]),
);
const team = (rootId: string, name: string) => ({ id: `team-${rootId}`, name, rootId }) as Team;
const teams = [team("g", "General"), team("m", "Marketing")];
const said = (openedFor: string, offered = teams) => placesForNew(tree, openedFor, offered).map(({ kind, name }) => `${kind}: ${name}`);

describe("where a new design can go", () => {
  it("is Private, then the team folders the person can add to", () => {
    expect(said(PRIVATE)).toEqual(["private: Private", "team: General", "team: Marketing"]);
    // Opened for a team folder nothing moves: it is one of them.
    expect(said("m")).toEqual(said(PRIVATE));
  });

  it("starts with the folder it was opened for, when that is one further down", () => {
    expect(said("launch")).toEqual(["folder: Marketing / Spring launch", "private: Private", "team: General", "team: Marketing"]);
  });

  it("still says where it was opened for a team folder the person can only read", () => {
    expect(said("m", [team("g", "General")])).toEqual(["folder: Marketing", "private: Private", "team: General"]);
  });
});
