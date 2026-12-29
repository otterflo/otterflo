import { describe, expect, it } from "vitest";
import { alex, FakeLog, runOf } from "@/features/changes/__tests__/fake-log";
import type { Team } from "@/lib/api/types";
import { emptyTree, loadTree, type TreeNode } from "@/lib/tree/tree-state";
import { changedRows, type ChangedRow } from "../changed";
import { placeOfRow, placesOf } from "../place";

const OWN = "0f2b6c1e-7a53-8c1d-9e4f-2b7d90c1aa10";
const THEIRS = "5d1e8a40-1c22-8f3a-a6b7-91c0d2e3f4a5";
const team = (id: string, rootId: string) => ({ id, name: id, rootId }) as Team;
const DEV = team("t-dev", "r-dev");
const SALES = team("t-sales", "r-sales");
const root = (id: string): TreeNode => ({ id, parentId: null, rootId: id, kind: "folder", name: id, path: "", updatedAt: "2026-12-26T09:00:00.000Z", updatedBy: { userId: "u", name: "", agent: null } });
const places = placesOf(loadTree(emptyTree, { full: true, cursor: "1", removed: [], nodes: [root("r-dev"), root("r-sales"), root(OWN)] }), new Map([DEV, SALES].map((each) => [each.rootId, each])));

const inRoot = (rootId: string) => ({ kind: "files", rootId }) as ChangedRow;

describe("placeOfRow", () => {
  it("is the team's folder, the reader's own Private, or what someone shared with them", () => {
    expect(placeOfRow(inRoot("r-dev"), places)).toEqual({ kind: "team", team: DEV });
    expect(placeOfRow(inRoot(OWN), places)).toEqual({ kind: "private" });
    expect(placeOfRow(inRoot(THEIRS), places)).toEqual({ kind: "shared" });
    expect(placeOfRow({ kind: "repo", teamId: "t-sales" } as never, places)).toEqual({ kind: "team", team: SALES });
    expect(placeOfRow({ kind: "comment", file: { rootId: "r-sales" } } as never, places)).toEqual({ kind: "team", team: SALES });
  });

  it("is none for files of two teams' folders, and for a folder the app doesn't know", () => {
    const placeOf = (...folders: string[]) => {
      const log = new FakeLog().root("Sales");
      for (const [index, folder] of folders.entries()) log.make(runOf("run-1"), `n-${index}`, folder, `page ${index}.md`);
      const tree = log.tree();
      const [row, ...others] = changedRows({ ...log.home(), comments: [] }, tree, alex.userId);
      expect(others).toEqual([]);
      return placeOfRow(row!, placesOf(tree, new Map(["Marketing", "Sales"].map((id) => [id, team(id, id)]))));
    };
    expect(placeOf("Marketing", "Marketing", "Marketing", "Marketing")).toEqual({ kind: "team", team: team("Marketing", "Marketing") });
    expect(placeOf("Marketing", "Marketing", "Sales", "Sales")).toBeNull();
    expect(placeOfRow(inRoot("r-gone"), places)).toBeNull();
    expect(placeOfRow({ kind: "repo", teamId: "t-gone" } as never, places)).toBeNull();
  });
});
