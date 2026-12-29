import { describe, expect, it } from "vitest";
import type { SharedByMe } from "@/features/files/shares";
import { emptyTree, loadTree } from "@/lib/tree/tree-state";
import { fullTree, node } from "@/test/fixtures";
import { countLosingShare } from "../to-team";

const inPrivate = (id: string, parentId: string, path: string) => node({ id, name: path.split("/").pop()!, parentId, rootId: "p", path });
const tree = loadTree(
  emptyTree,
  fullTree([
    node({ id: "p", name: "Private", kind: "folder" }),
    inPrivate("sketches", "p", "/Private/Sketches"),
    inPrivate("logo", "sketches", "/Private/Sketches/Logo"),
    inPrivate("logo-json", "logo", "/Private/Sketches/Logo/design.json"),
    inPrivate("card", "p", "/Private/Card"),
    inPrivate("card-json", "card", "/Private/Card/design.json"),
  ]),
);
const shared = (nodeId: string, ...userIds: string[]) => ({ nodeId, people: userIds.map((userId) => ({ userId, name: userId })) }) as unknown as SharedByMe;

describe("who loses a design that moves out of Private", () => {
  it("is everyone it is shared with, by itself, by something in it or by the folder it is in, once each", () => {
    const shares = [shared("sketches", "sam"), shared("logo", "sam", "dana"), shared("logo-json", "casey"), shared("card", "riley")];
    expect(countLosingShare(tree, "logo", shares)).toBe(3);
    expect(countLosingShare(tree, "card", shares)).toBe(1);
  });

  it("is nobody when nobody had it", () => {
    expect(countLosingShare(tree, "card", [shared("sketches", "sam")])).toBe(0);
    expect(countLosingShare(tree, "logo", [])).toBe(0);
  });
});
