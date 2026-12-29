import { describe, expect, it } from "vitest";
import { emptyTree, loadTree } from "@/lib/tree/tree-state";
import { fullTree, node } from "@/test/fixtures";
import { agentsCanChange, whyAgentsCant } from "../agents-can";

const TEAM = "4f0e2c1a-7b3d-4c5e-8f6a-9b0c1d2e3f4a";
/** A private root's id is a version-8 UUID. The person's own is at the top of the tree, nobody else's is. */
const MINE = "4f0e2c1a-7b3d-8c5e-8f6a-9b0c1d2e3f4a";
const THEIRS = "5a0e2c1a-7b3d-8c5e-8f6a-9b0c1d2e3f4a";
const tree = loadTree(emptyTree, fullTree([node({ id: TEAM, name: "Marketing", kind: "folder" }), node({ id: MINE, name: "Private", kind: "folder" })]));

describe("what agents can change", () => {
  it("is what lies in a team folder, and nothing in anybody's Private", () => {
    expect([TEAM, MINE, THEIRS].map(agentsCanChange)).toEqual([true, false, false]);
  });

  it("says why not in the words of where it is", () => {
    expect(whyAgentsCant(tree, TEAM)).toBeNull();
    expect(whyAgentsCant(tree, MINE)).toEqual({ reason: "Agents can read what is in Private, not change it.", isOwn: true });
    expect(whyAgentsCant(tree, THEIRS)).toEqual({ reason: "Agents can read what is shared with you, not change it.", isOwn: false });
  });
});
