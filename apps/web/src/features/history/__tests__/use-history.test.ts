import { describe, expect, it } from "vitest";
import { changeEntries } from "@/features/changes/change-entries";
import { steady } from "../use-history";
import { change, page, treeWith } from "./answers";

const TREE = treeWith(["brief", "plan"]);
const daysOf = (...changes: Array<number | ReturnType<typeof change>>) => changeEntries(page(changes), { tree: TREE, me: "u_alex", timeZone: "America/Chicago" });
const lines = (days: ReturnType<typeof daysOf>) => days.flatMap(({ entries }) => entries);

describe("lines that stay", () => {
  it("are the same objects while they say the same, wherever they are in the list", () => {
    const before = daysOf(9, change(8, { nodeId: "plan" }));
    const now = steady(before, daysOf(change(50, { nodeId: "plan" }), 9, change(8, { nodeId: "plan" })));
    expect(lines(now)).toHaveLength(3);
    expect(lines(now)[1]).toBe(lines(before)[0]);
    expect(lines(now)[2]).toBe(lines(before)[1]);
  });

  it("are new ones when they went on", () => {
    const before = daysOf(9);
    const [line] = lines(steady(before, daysOf(change(12, { firstId: "9", version: 3 }))));
    expect(line).not.toBe(lines(before)[0]);
    expect(line!.key).toBe(lines(before)[0]!.key);
  });
});
