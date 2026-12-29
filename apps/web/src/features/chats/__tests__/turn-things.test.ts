import { describe, expect, it } from "vitest";
import { parseDoneAction, type DoneAction } from "@/features/runs/done-actions";
import { emptyTree, loadTree } from "@/lib/tree/tree-state";
import { fullTree, node } from "@/test/fixtures";
import type { RunFileChange } from "../run-types";
import { menuOf, turnThings, undoOf, type TurnThing } from "../turn-things";

/*
 * What stands under an answer: one card for each thing the agent made or changed, by a file or by one of
 * Otterflo's tools, a line for what has no card, and never a trace of what the reader can't open.
 */

const CHAT = "0193f2aa-0000-4000-8000-000000000001";
const tree = loadTree(
  emptyTree,
  fullTree([
    node({ id: "dev", name: "Development", kind: "folder", path: "/Development" }),
    node({ id: "plan", name: "plan.md", parentId: "dev", rootId: "dev", path: "/Development/plan.md" }),
    node({ id: "hero", name: "hero.png", parentId: "dev", rootId: "dev", path: "/Development/hero.png", mediaType: "image/png" }),
    node({ id: "tasks", name: "Tasks", kind: "folder", parentId: "dev", rootId: "dev", path: "/Development/Tasks" }),
    node({ id: "task", name: "DEV-14 Fix the login page.md", parentId: "tasks", rootId: "dev", path: "/Development/Tasks/DEV-14 Fix the login page.md" }),
  ]),
);

let seq = 0;
const did = (raw: Record<string, unknown>): DoneAction => parseDoneAction(++seq, { path: null, undo: null, ...raw })!;
const image = (nodeId: string) => ({ nodeId, mediaType: "image/png", size: 12_000, width: 800, height: 600 });
const TASK = "/Development/Tasks/DEV-14 Fix the login page.md";
const created = () => did({ tool: "create_task", text: "Created DEV-14 Fix the login page", path: TASK, undo: { kind: "delete", nodeId: "task" } });
const moved = (version: number) => did({ tool: "update_task", text: "Moved DEV-14 to Done", path: TASK, undo: { kind: "restore", nodeId: "task", version } });
const routine = (change: "created" | "changed", id = "r-1", name = "Weekly bug digest") =>
  did({ tool: change === "created" ? "create_routine" : "update_routine", text: "Made a routine", item: { kind: "routine", id, change, name } });
const rule = (id: string, name: string) => did({ tool: "change_plugin_rules", text: "Changed what agents may do", item: { kind: "account", id, change: "changed", name } });
const plan: RunFileChange = { nodeId: "plan", path: "/Development/plan.md", version: 4, baseVersion: 3, added: 2, removed: 1 };

const made = (done: DoneAction[], files: RunFileChange[] = [], undone?: ReadonlySet<string>) => turnThings({ done, files, paths: files.map((file) => file.path), tree, undone });
const words = (thing: TurnThing) => (thing.kind === "change" ? `${thing.row.kind} ${thing.row.name}` : thing.kind === "item" ? `${thing.item.kind} ${thing.item.name} ${thing.changes ?? "new"}` : `image ${thing.image.nodeId}`);

describe("the cards under an answer", () => {
  it("are one for each thing, however many calls it took", () => {
    const { things, lines } = made([created(), moved(1), moved(2)], [plan]);
    expect(things.map(words)).toEqual(["task Fix the login page", "file plan.md"]);
    expect(things[0]).toMatchObject({ done: [{ tool: "create_task" }, { tool: "update_task" }, { tool: "update_task" }] });
    expect(lines).toEqual([]);
  });

  it("are one when a tool and the run's own saves changed the same file", () => {
    const { things } = made([moved(1)], [{ ...plan, nodeId: "task", path: TASK }]);
    expect(things).toHaveLength(1);
    expect(things[0]).toMatchObject({ row: { files: [{ nodeId: "task" }] }, done: [{ tool: "update_task" }] });
  });

  it("say how often a routine changed, or that it is new", () => {
    expect(made([routine("changed"), routine("changed")]).things.map(words)).toEqual(["routine Weekly bug digest 2"]);
    expect(made([routine("created"), routine("changed")]).things.map(words)).toEqual(["routine Weekly bug digest new"]);
    expect(made([routine("changed", "r-1"), routine("changed", "r-2", "Shipped")]).things.map(words)).toEqual(["routine Weekly bug digest 1", "routine Shipped 1"]);
  });

  it("say how many rules of an account changed, one card for each account", () => {
    expect(made([rule("slack", "Acme Slack"), rule("slack", "Acme Slack"), rule("mail", "Acme Mail")]).things.map(words)).toEqual(["account Acme Slack 2", "account Acme Mail 1"]);
  });

  it("are an image in the workspace as its file, and one in the chat's own files as itself", () => {
    const inFolder = did({ tool: "generate_image", text: "Generated hero.png", path: "/Development/hero.png", undo: { kind: "delete", nodeId: "hero" }, image: image("hero") });
    const inChat = did({ tool: "generate_image", text: "Generated Cover.png", path: `/Chat files ${CHAT}/Cover.png`, image: image("cover") });
    expect(made([inFolder, inChat]).things.map(words)).toEqual(["file hero.png", "image cover"]);
  });

  it("are lines for a file back at an older version, a Guide, and a task that is gone", () => {
    const restored = did({ tool: "restore_version", text: "Restored plan.md to version 2", path: "/Development/plan.md", undo: { kind: "restore", nodeId: "plan", version: 3 } });
    const guide = did({ tool: "update_instructions", text: "Changed the workspace's Guide", undo: { kind: "instructions", scope: "workspace", version: 3 } });
    const gone = did({ tool: "create_task", text: "Created DEV-15 Old idea", path: "/Development/Tasks/DEV-15 Old idea.md", undo: { kind: "delete", nodeId: "task-15" } });
    const { lines, things } = made([restored, guide, gone]);
    expect(lines.map((line) => line.text)).toEqual(["Restored plan.md to version 2", "Changed the workspace's Guide", "Created DEV-15 Old idea"]);
    expect(things).toEqual([]);
    // The person who took it back still sees which one it was.
    expect(made([gone], [], new Set(["task-15"])).things.map(words)).toEqual(["task Old idea"]);
  });

  it("don't tell a reader about a routine they can't open: not a card, not a line, not a number", () => {
    const hidden = parseDoneAction(99, { tool: "create_routine", hidden: true });
    expect(hidden).toBeNull();
    expect(made([], [])).toEqual({ lines: [], things: [], rest: [] });
  });
});

describe("what a card's Undo takes back", () => {
  it("is every change, the newest first", () => {
    const [thing] = made([created(), moved(1), moved(2)]).things;
    expect(thing?.kind === "change" && undoOf(thing.row, thing.done).map((change) => [change.kind, change.from])).toEqual([
      ["changed", 2],
      ["changed", 1],
      ["made", null],
    ]);
  });

  it("isn't the same change twice, when a tool saved in between the run's own saves", () => {
    const [thing] = made([moved(4)], [{ ...plan, nodeId: "task", path: TASK, baseVersion: 3, version: 6 }]).things;
    expect(thing?.kind === "change" && undoOf(thing.row, thing.done)).toMatchObject([{ kind: "changed", from: 3, to: 6 }]);
    const [later] = made([moved(6)], [{ ...plan, nodeId: "task", path: TASK, baseVersion: 3, version: 6 }]).things;
    expect(later?.kind === "change" && undoOf(later.row, later.done).map((change) => change.from)).toEqual([6, 3]);
  });
});

describe("what a card's menu has", () => {
  const menu = (thing: TurnThing | undefined, change: Partial<Parameters<typeof menuOf>[0]> = {}) => {
    if (thing?.kind !== "change") throw new Error("not a change");
    return menuOf({ row: thing.row, done: thing.done, isNew: false, takenBack: false, canWrite: true, ...change });
  };
  const [page] = made([], [plan]).things;
  const [task] = made([moved(1)]).things;

  it("has what changed and Undo for a page an agent changed", () => {
    expect(menu(page)).toMatchObject({ see: { nodeId: "plan", version: 4 }, undo: [{ kind: "changed", from: 3, to: 4 }] });
  });

  it("has no Undo for someone who may only read the file, and still shows what changed", () => {
    expect(menu(page, { canWrite: false })).toMatchObject({ see: { nodeId: "plan" }, undo: [] });
    expect(menu(task, { canWrite: false }).undo).toEqual([]);
  });

  it("has nothing to compare for a file it made, and neither once it was taken back", () => {
    expect(menu(page, { isNew: true })).toMatchObject({ see: null, undo: [{ nodeId: "plan" }] });
    expect(menu(page, { takenBack: true })).toEqual({ see: null, undo: [] });
  });
});
