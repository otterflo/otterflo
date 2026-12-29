import { describe, expect, it } from "vitest";
import type { HistoryAnswer } from "@/features/changes/history-answer";
import { asSeenNow, meets, narrowed, withNewest, withOlder } from "../known";
import { answer, at, change, page, repoChange, routineChange, treeWith } from "./answers";

const ids = ({ changes }: HistoryAnswer) => changes.map(({ id }) => Number(id));
const TEAMS = new Map([["team-m", "m"], ["team-s", "s"]]);

describe("reading the newest again", () => {
  it("puts what is new on top, and keeps the pages from before with where they go on", () => {
    const known = withOlder(page([9, 8, 7], "after-7"), page([6, 5], "after-5"));
    const now = withNewest(known, page([10, 9, 8], "after-8", { since: at(6) }));
    expect(ids(now)).toEqual([10, 9, 8, 7, 6, 5]);
    expect(now.nextCursor).toBe("after-5");
    expect(now.since).toBe(at(6));
  });

  it("has a change that went on once, as it is now", () => {
    const known = page([9, 8], "after-8");
    const grown = change(12, { firstId: "9", startedAt: at(9), version: 5 });
    const now = withNewest(known, page([grown, 8], "after-8"));
    expect(ids(now)).toEqual([12, 8]);
    expect(now.changes[0]!.version).toBe(5);
  });

  it("drops what isn't told anymore, and only down to where it read", () => {
    const known = page([9, 8, 7, 6], "after-6", { repoChanges: [repoChange(8), repoChange(5)], routineChanges: [routineChange(9)] });
    const now = withNewest(known, page([9, 7], "after-7"));
    expect(ids(now)).toEqual([9, 7, 6]);
    expect(now.repoChanges.map(({ id }) => id)).toEqual(["turn-5"]);
    expect(now.routineChanges).toEqual([]);
  });

  it("starts anew when it can't tell what happened in between", () => {
    const known = page([9, 8, 7], "after-7");
    const newest = page([30, 29, 28], "after-28");
    expect(meets(newest, known)).toBe(false);
    expect(withNewest(known, newest)).toBe(newest);
  });

  it("isn't fooled by a change that went on: what was between is still missing", () => {
    const known = page([9, 8], "after-8");
    const newest = page([change(30, { firstId: "9" }), 29, 28], "after-28");
    expect(meets(newest, known)).toBe(false);
  });

  it("is everything when there is no page before it", () => {
    const newest = page([3, 1]);
    expect(withNewest(page([3, 2, 1], "after-1"), newest)).toBe(newest);
    expect(withNewest(page([]), newest)).toBe(newest);
  });
});

describe("reading the page before", () => {
  it("goes on where that page ends, and leaves the visit as it was", () => {
    const known = page([9, 8], "after-8", { since: at(8) });
    const now = withOlder(known, page([7, 6], null, { since: at(9) }));
    expect(ids(now)).toEqual([9, 8, 7, 6]);
    expect(now.nextCursor).toBeNull();
    expect(now.since).toBe(at(8));
  });

  it("goes on after a page with nothing on it", () => {
    expect(withOlder(page([9], "after-9"), page([], "after-3")).nextCursor).toBe("after-3");
  });
});

describe("another filter's answer, until its own is there", () => {
  const all = answer({
    changes: [
      change(9, { by: { userId: "u_alex", name: "Alex Morgan", agent: { id: "otterflo", name: "Otterflo" }, runId: "run-1", device: null } }),
      change(8),
      change(7, { rootId: "s" }),
      change(6, { by: { userId: "otterflo-projects-mover", name: "Otterflo", agent: null, runId: null, device: null } }),
    ],
    repoChanges: [repoChange(5)],
    routineChanges: [routineChange(4), routineChange(3, { by: null }), routineChange(2, { teamId: "team-s" })],
  });
  const linesOf = (filter: Parameters<typeof narrowed>[1], rootId: string | null) => {
    const now = narrowed(all, filter, rootId);
    return [...ids(now), ...now.repoChanges.map(({ id }) => id), ...now.routineChanges.map(({ id }) => id)];
  };

  it("has what agents did, and what Otterflo did by itself", () => {
    expect(linesOf({ who: "agents", team: null }, null)).toEqual([9, 6, "turn-5", "routine-3"]);
    expect(linesOf({ who: "people", team: null }, null)).toEqual([8, 7, "routine-4", "routine-2"]);
  });

  it("has what is in one team folder", () => {
    expect(linesOf({ who: "everyone", team: "team-s" }, "s")).toEqual([7, "routine-2"]);
    expect(linesOf({ who: "agents", team: "team-m" }, "m")).toEqual([9, 6, "turn-5", "routine-3"]);
    expect(linesOf({ who: "everyone", team: "private" }, "mine")).toEqual([]);
  });

  it("has nothing of a folder nobody knows yet", () => {
    expect(ids(narrowed(answer({ changes: [change(9)] }), { who: "everyone", team: "team-x" }, null))).toEqual([]);
  });
});

describe("what someone may be told now", () => {
  const seen = (given: HistoryAnswer, tree = treeWith(["brief", "plan"])) => asSeenNow(given, tree, TEAMS);

  it("leaves a change alone while its file is there", () => {
    const given = page([9, change(8, { kind: "rename", before: { name: "old.md", path: "/Marketing/old.md", parentId: "m" } })]);
    expect(seen(given).changes).toEqual(given.changes);
    expect(seen(given).changes[0]).toBe(given.changes[0]);
  });

  it("says nothing of a file that went out of sight, however old the page is", () => {
    const given = withOlder(page([change(9, { nodeId: "salaries" }), 8], "after-8"), page([change(3, { nodeId: "salaries" }), 2]));
    expect(ids(seen(given))).toEqual([8, 2]);
  });

  it("still says what was deleted, and what was done to it before", () => {
    const given = page([change(9, { nodeId: "old", kind: "delete" }), change(8, { nodeId: "old" }), 7]);
    expect(seen(given).changes.map(({ id, gone }) => [Number(id), gone])).toEqual([[9, true], [8, true], [7, false]]);
  });

  it("says nothing of a deleted file whose folder went", () => {
    const inFolder = { nodeId: "old", parentId: "launch", path: "/Marketing/Launch/old.md", gone: true };
    expect(ids(seen(page([change(9, { ...inFolder, kind: "delete" }), 8])))).toEqual([8]);
    // Nor of one in a team folder the person has left.
    expect(ids(seen(page([change(9, { nodeId: "old", rootId: "s", parentId: null, kind: "delete", gone: true }), 8])))).toEqual([8]);
  });

  it("doesn't take a file that was deleted and brought back for a deleted one", () => {
    const given = page([change(9, { kind: "restore", fromVersion: 2, version: 2, gone: true }), change(8, { kind: "delete", gone: true })]);
    expect(seen(given).changes.map(({ gone }) => gone)).toEqual([false, false]);
    // And one that came back and moved away is out of sight.
    const away = page([change(9, { nodeId: "old", kind: "restore", fromVersion: 2, version: 2 }), change(8, { nodeId: "old", kind: "delete" })]);
    expect(seen(away).changes).toEqual([]);
  });

  it("keeps the old place of a move to itself when that folder is out of sight", () => {
    const before = { name: "brief.md", path: "/Sales/Deals/brief.md", parentId: "deals" };
    expect(seen(page([change(9, { kind: "move", before })])).changes[0]).toMatchObject({ before: null, path: "/Marketing/brief.md" });
  });

  it("tells a change in a folder that is out of sight now as the file is today, and no move into it", () => {
    const there = { parentId: "deals", rootId: "s", name: "secret name.md", path: "/Sales/Deals/secret name.md" };
    const given = page([change(9, { kind: "move", ...there }), change(8, there)]);
    expect(seen(given).changes).toEqual([expect.objectContaining({ id: "8", parentId: null, rootId: "m", name: "brief.md", path: "/Marketing/brief.md" })]);
  });

  it("leaves out a repo and a routine whose folder is out of sight", () => {
    const given = answer({
      repoChanges: [repoChange(9, { nodeId: "repo" }), repoChange(8, { nodeId: "brief" }), repoChange(7)],
      routineChanges: [routineChange(6), routineChange(5, { teamId: "team-s" }), routineChange(4, { teamId: "team-new" })],
    });
    expect(seen(given).repoChanges.map(({ id }) => id)).toEqual(["turn-8", "turn-7"]);
    // A team the app doesn't know yet is the server's word.
    expect(seen(given).routineChanges.map(({ id }) => id)).toEqual(["routine-6", "routine-4"]);
  });
});
