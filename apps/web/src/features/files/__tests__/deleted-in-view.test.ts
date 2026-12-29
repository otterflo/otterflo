import { describe, expect, it } from "vitest";
import { leaveBehind, takeLeftBehind } from "@/features/live/left-behind";
import { at, fileParam } from "@/lib/links";
import { emptyTree, loadTree } from "@/lib/tree/tree-state";
import { fullTree, node } from "@/test/fixtures";
import { deletedWords, inViewAt } from "../deleted-in-view";

const [ROOT, FOLDER, PAGE] = ["10000000-0000-4000-8000-000000000001", "10000000-0000-4000-8000-000000000002", "10000000-0000-4000-8000-000000000003"];
const tree = loadTree(
  emptyTree,
  fullTree([
    node({ id: ROOT, name: "Marketing", path: "/Marketing", kind: "folder", rootId: ROOT, parentId: null }),
    node({ id: FOLDER, name: "Launch", path: "/Marketing/Launch", kind: "folder", rootId: ROOT, parentId: ROOT }),
    node({ id: PAGE, name: "plan.md", path: "/Marketing/Launch/plan.md", rootId: ROOT, parentId: FOLDER }),
  ]),
);
const address = `/w/acme/files/${fileParam({ id: PAGE, name: "plan.md" })}`;
const casey = { userId: "u_casey", name: "Casey Reed", agent: null };
const deleted = (nodeId: string, name: string, by: Parameters<typeof deletedWords>[0]["by"] = casey) => ({ kind: "delete" as const, nodeId, name, by });

describe("somebody deletes what is open", () => {
  const open = inViewAt(address, tree);

  it("knows what an address shows, and the folders around it", () => {
    expect(open).toMatchObject({ id: PAGE, isDesign: false });
    expect([...open!.folders].sort()).toEqual([ROOT, FOLDER]);
    expect(inViewAt("/w/acme/tasks/DEV-52", tree)).toBeNull();
    expect(inViewAt(`/w/acme${at.home().to.replace("/w/$workspace", "")}`, tree)).toBeNull();
  });

  it("says who did, for the file and for a folder around it", () => {
    expect(deletedWords(deleted(PAGE, "plan.md"), open, "u_alex")).toBe(`Casey Reed deleted ${open!.name}`);
    expect(deletedWords(deleted(FOLDER, "Launch"), open, "u_alex")).toBe(`Casey Reed deleted Launch, with ${open!.name} in it`);
    expect(deletedWords(deleted(PAGE, "plan.md", { ...casey, agent: { id: "otterflo", name: "Otterflo" } }), open, casey.userId)).toBe(`Otterflo deleted ${open!.name}`);
  });

  it("is quiet about what they did themselves, about other files and about other changes", () => {
    expect(deletedWords(deleted(PAGE, "plan.md"), open, casey.userId)).toBeNull();
    expect(deletedWords(deleted("other", "notes.md"), open, "u_alex")).toBeNull();
    expect(deletedWords(deleted(PAGE, "plan.md"), null, "u_alex")).toBeNull();
    expect(deletedWords({ ...deleted(PAGE, "plan.md"), kind: "update" }, open, "u_alex")).toBeNull();
  });

  it("keeps what was being written there, for once", () => {
    leaveBehind(PAGE, { text: "# Plan\n\nHalf a sen", baseVersion: 3 });
    expect(takeLeftBehind(PAGE)).toEqual({ text: "# Plan\n\nHalf a sen", baseVersion: 3 });
    expect(takeLeftBehind(PAGE)).toBeNull();
  });
});
