import { describe, expect, it } from "vitest";
import { emptyTree, loadTree } from "@/lib/tree/tree-state";
import { fullTree, node } from "@/test/fixtures";
import { listDesigns } from "../list";
import { inOrder } from "../steady-order";
import { tileTime } from "../tile-time";
import { filesOfDesigns } from "../writing";

const at = (day: number, hour = 9) => `2026-12-${String(day).padStart(2, "0")}T${String(hour).padStart(2, "0")}:00:00Z`;
const design = (id: string, name: string, updatedAt: string) => [
  node({ id, name, kind: "folder", parentId: "m", rootId: "m" }),
  node({ id: `${id}-json`, name: "design.json", parentId: id, rootId: "m", updatedAt }),
  node({ id: `${id}-boards`, name: "artboards", kind: "folder", parentId: id, rootId: "m" }),
  node({ id: `${id}-1`, name: "one.html", parentId: `${id}-boards`, rootId: "m", updatedAt }),
];
const team = node({ id: "m", name: "Marketing", kind: "folder" });
const treeOf = (...nodes: ReturnType<typeof design>) => loadTree(emptyTree, fullTree([team, ...nodes]));
const ids = (designs: ReturnType<typeof listDesigns> | null) => designs?.map((each) => each.node.id) ?? null;

describe("the order of the wall while someone looks at it", () => {
  const before = listDesigns(treeOf(...design("a", "Invite screen", at(20)), ...design("b", "Holiday post", at(18))));

  it("holds when one of them is saved, with its new time", () => {
    expect(ids(before)).toEqual(["a", "b"]);
    const saved = listDesigns(treeOf(...design("a", "Invite screen", at(20)), ...design("b", "Holiday post", at(21))));
    expect(ids(saved)).toEqual(["b", "a"]);
    const kept = inOrder(saved, ["a", "b"]);
    expect(ids(kept)).toEqual(["a", "b"]);
    expect(kept![1]!.updatedAt).toBe(at(21));
  });

  it("is taken anew when a design came, went or was swapped for another", () => {
    expect(inOrder(before, ["a"])).toBeNull();
    expect(inOrder(before, ["a", "b", "c"])).toBeNull();
    expect(inOrder(before, ["a", "c"])).toBeNull();
  });
});

describe("the time under a picture", () => {
  it("is the clock today, the whole weekday within the week, then the date", () => {
    const now = new Date(2026, 11, 26, 18, 0);
    const local = (day: number, hour: number) => new Date(2026, 11, day, hour, 4).toISOString();
    expect(tileTime(local(26, 9), now)).toBe("9:04 AM");
    expect(tileTime(local(25, 9), now)).toBe("Friday");
    expect(tileTime(local(20, 9), now)).toBe("Sunday");
    expect(tileTime(local(19, 9), now)).toBe("Dec 19");
    expect(tileTime(new Date(2025, 11, 3).toISOString(), now)).toBe("Dec 3, 2025");
  });
});

describe("what an agent writes", () => {
  it("is found by the design or the brand kit it is in", () => {
    const state = treeOf(
      ...design("a", "Invite screen", at(20)),
      node({ id: "kit", name: "Tide brand", kind: "folder", parentId: "m", rootId: "m" }),
      node({ id: "tokens", name: "tokens.json", parentId: "kit", rootId: "m" }),
      node({ id: "brief", name: "Brief.md", parentId: "m", rootId: "m" }),
    );
    expect(filesOfDesigns(state, new Set(["a-1", "a-json", "tokens", "brief", "gone"]))).toEqual(
      new Map([
        ["a", new Set(["a-1", "a-json"])],
        ["kit", new Set(["tokens"])],
      ]),
    );
  });
});
