import { describe, expect, it } from "vitest";
import { emptyTree, loadTree } from "@/lib/tree/tree-state";
import { fullTree, node } from "@/test/fixtures";
import { designCount, kitTitle, listBrandKits, listEverything } from "../brand-kits";

const inside = (rootId: string, partial: Parameters<typeof node>[0]) => node({ rootId, ...partial });
const tree = loadTree(
  emptyTree,
  fullTree([
    node({ id: "g", name: "General", kind: "folder" }),
    inside("g", { id: "company", name: "Company", kind: "folder", parentId: "g" }),
    inside("g", { id: "brand", name: "brand", kind: "folder", parentId: "company", updatedAt: "2026-12-01T09:00:00Z" }),
    inside("g", { id: "colors", name: "colors.md", parentId: "brand", updatedAt: "2026-12-03T09:00:00Z" }),
    node({ id: "m", name: "Marketing", kind: "folder" }),
    inside("m", { id: "spring", name: "Spring launch", kind: "folder", parentId: "m" }),
    inside("m", { id: "spring-brand", name: "Brand", kind: "folder", parentId: "spring" }),
    inside("m", { id: "spring-tokens", name: "tokens.json", parentId: "spring-brand", updatedAt: "2026-12-20T09:00:00Z" }),
    inside("m", { id: "tide", name: "Tide brand", kind: "folder", parentId: "m" }),
    inside("m", { id: "tide-tokens", name: "Tokens.json", parentId: "tide", updatedAt: "2026-12-10T09:00:00Z" }),
    // A design with a tokens.json of its own is a design.
    inside("m", { id: "post", name: "Faster list post", kind: "folder", parentId: "m" }),
    inside("m", { id: "post-manifest", name: "design.json", parentId: "post", updatedAt: "2026-12-18T09:00:00Z" }),
    inside("m", { id: "post-tokens", name: "tokens.json", parentId: "post" }),
    // A team folder isn't one, whatever lies in it.
    inside("m", { id: "stray", name: "tokens.json", parentId: "m" }),
  ]),
);

describe("brand kits among the designs", () => {
  it("finds the company's own and every folder with a tokens.json, named after whose it is, newest change first", () => {
    expect(listBrandKits(tree, "Acme").map(({ node: { id }, stem, folderPath, updatedAt, isKit }) => ({ id, stem, folderPath, updatedAt, isKit }))).toEqual([
      { id: "spring-brand", stem: "Spring launch brand kit", folderPath: "/Marketing/Spring launch", updatedAt: "2026-12-20T09:00:00Z", isKit: true },
      { id: "tide", stem: "Tide brand kit", folderPath: "/Marketing", updatedAt: "2026-12-10T09:00:00Z", isKit: true },
      { id: "brand", stem: "Acme brand kit", folderPath: "/General/Company", updatedAt: "2026-12-03T09:00:00Z", isKit: true },
    ]);
  });

  it("counts them with the designs, and lists all of them by their last change", () => {
    expect(designCount(tree)).toBe(4);
    expect(listEverything(tree, "Acme").map((design) => design.node.id)).toEqual(["spring-brand", "post", "tide", "brand"]);
  });

  it("leaves out the company's folder while there is nothing in it", () => {
    const early = loadTree(
      emptyTree,
      fullTree([
        node({ id: "g", name: "General", kind: "folder" }),
        inside("g", { id: "company", name: "Company", kind: "folder", parentId: "g" }),
        inside("g", { id: "brand", name: "brand", kind: "folder", parentId: "company" }),
      ]),
    );
    expect(listBrandKits(early, "Acme")).toEqual([]);
    expect(designCount(early)).toBe(0);
  });

  it("says brand kit once", () => {
    expect(["Acme", "Acme brand", "Acme Brand Kit", "Acme brand-kit", "brand", ""].map(kitTitle)).toEqual(["Acme brand kit", "Acme brand kit", "Acme brand kit", "Acme brand kit", "Brand kit", "Brand kit"]);
  });
});
