import { describe, expect, it } from "vitest";
import { emptyTree, loadTree } from "@/lib/tree/tree-state";
import { fullTree, node } from "@/test/fixtures";
import { movedBefore, type Favorite } from "../favorites";
import { favoritePlace, shownFavorites } from "../favorites-section";

const PRIVATE_ROOT = "0b9c3d20-1111-8222-9333-444455556666";

const favorite = (partial: Partial<Favorite> & Pick<Favorite, "kind" | "id">): Favorite => ({
  name: partial.id,
  node: null,
  teamspace: null,
  private: false,
  starredAt: "2026-12-08T09:00:00.000Z",
  ...partial,
});

describe("favorites", () => {
  const a = favorite({ kind: "node", id: "a" });
  const b = favorite({ kind: "chat", id: "b" });
  const c = favorite({ kind: "routine", id: "c" });

  it("moves one before another, or last, as the API will", () => {
    expect(movedBefore([a, b, c], c, a).map((item) => item.id)).toEqual(["c", "a", "b"]);
    expect(movedBefore([a, b, c], a, null).map((item) => item.id)).toEqual(["b", "c", "a"]);
    expect(movedBefore([a, b, c], b, b).map((item) => item.id)).toEqual(["a", "b", "c"]);
    // A node and a chat with the same id are two favorites.
    expect(movedBefore([a, favorite({ kind: "chat", id: "a" })], { kind: "chat", id: "a" }, a).map((item) => item.kind)).toEqual(["chat", "node"]);
  });

  it("leaves out a node the tree no longer has, at once", () => {
    const tree = loadTree(emptyTree, fullTree([node({ id: "m", name: "Marketing", kind: "folder" }), node({ id: "a", name: "plan.md", parentId: "m", rootId: "m" })]));
    const gone = favorite({ kind: "node", id: "deleted" });
    expect(shownFavorites([a, gone, b], tree).map((item) => item.id)).toEqual(["a", "b"]);
    // Before the tree loads, nothing is left out.
    expect(shownFavorites([a, gone], emptyTree)).toHaveLength(2);
  });

  it("names the teamspace, Private for the person's own, and nothing for a chat", () => {
    const team = (rootId: string) => (rootId === "m" ? "Marketing" : undefined);
    expect(favoritePlace(a, node({ id: "a", name: "plan.md", parentId: "m", rootId: "m" }), team)).toBe("Marketing");
    expect(favoritePlace(a, node({ id: "a", name: "plan.md", parentId: PRIVATE_ROOT, rootId: PRIVATE_ROOT }), team)).toBe("Private");
    expect(favoritePlace(b, undefined, team)).toBeNull();
    expect(favoritePlace(favorite({ kind: "routine", id: "c", teamspace: { teamId: "t", name: "Sales", color: "red", icon: "chart" } }), undefined, team)).toBe("Sales");
  });
});
