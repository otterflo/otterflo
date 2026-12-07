import { describe, expect, it } from "vitest";
import { emptyTree, loadTree } from "@/lib/tree/tree-state";
import { fullTree, node } from "@/test/fixtures";
import { designOf } from "../open-node";

/*
 * What a node opens as (contracts/design.md, "Where a design opens"): a design, or anything inside
 * one, opens as its design. Where it opens is shell/open-item.ts's (its tests).
 */

const tree = loadTree(
  emptyTree,
  fullTree([
    node({ id: "m", name: "Marketing", kind: "folder" }),
    node({ id: "launch", name: "Spring launch", kind: "folder", parentId: "m", rootId: "m" }),
    // A design marked by its design.json, with its files.
    node({ id: "p", name: "Social posts", kind: "folder", parentId: "launch", rootId: "m" }),
    node({ id: "pm", name: "design.json", parentId: "p", rootId: "m" }),
    node({ id: "pi", name: "index.html", parentId: "p", rootId: "m" }),
    node({ id: "pab", name: "artboards", kind: "folder", parentId: "p", rootId: "m" }),
    node({ id: "pa1", name: "instagram-post.html", parentId: "pab", rootId: "m" }),
    node({ id: "pas", name: "assets", kind: "folder", parentId: "p", rootId: "m" }),
    node({ id: "plogo", name: "logo.svg", parentId: "pas", rootId: "m" }),
    // A legacy design, known by its name.
    node({ id: "d", name: "ads.design", kind: "folder", parentId: "m", rootId: "m" }),
    node({ id: "dab", name: "artboards", kind: "folder", parentId: "d", rootId: "m" }),
    node({ id: "da1", name: "k3f9x2ab.html", parentId: "dab", rootId: "m" }),
    // Plain files and folders.
    node({ id: "brief", name: "brief.md", parentId: "launch", rootId: "m" }),
    node({ id: "f", name: "Photos", kind: "folder", parentId: "m", rootId: "m" }),
  ]),
);

describe("what a node opens as", () => {
  it("finds the design a node is, or sits inside", () => {
    expect(designOf(tree, "p")?.id).toBe("p");
    for (const inside of ["pm", "pi", "pab", "pa1", "pas", "plogo"]) expect(designOf(tree, inside)?.id, inside).toBe("p");
    expect(designOf(tree, "d")?.id).toBe("d");
    expect(designOf(tree, "da1")?.id).toBe("d");
  });

  it("finds none for plain files, folders, team folders and nodes the tree doesn't have", () => {
    for (const plain of ["brief", "f", "launch", "m", "missing"]) expect(designOf(tree, plain), plain).toBeNull();
    expect(designOf(emptyTree, "p")).toBeNull();
  });
});
