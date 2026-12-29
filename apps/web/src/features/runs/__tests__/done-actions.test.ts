import { describe, expect, it } from "vitest";
import { agent, alex, FakeFiles, riley } from "@/features/changes/__tests__/fake-files";
import { guideChange } from "@/features/changes/change";
import { undoChanges, type UndoDeps, type UndoMessage, type UndoQuestion } from "@/features/changes/undo-run";
import { fileStorage } from "@/features/changes/undo-storage";
import { applyRunEvents, emptyRunState } from "@/features/chats/run-state";
import { parseRunEvent, type RunEvent } from "@/features/chats/run-types";
import { runPieces } from "@/features/chats/work-lines";
import { applyRunEvent, emptyRunView } from "@/features/tasks/run-events";
import { changeOfDone, chatOfFilesPath, openItemOf, parseDoneAction, withDoneAction } from "../done-actions";

/*
 * `action.done` (contracts/agent-runs.md, "Events"): what an agent did on its own in Auto that can
 * be undone, read field by field, shown as its own line below the work line, and undone without
 * losing what anyone wrote after it.
 */

const restored = {
  tool: "restore_version",
  text: "Restored pricing.md to version 12",
  path: "/Marketing/pricing.md",
  undo: { kind: "restore", nodeId: "n-pricing", version: 14 },
};
const created = {
  tool: "create_task",
  text: "Created DEV-14 Fix the login page",
  path: "/Development/tasks/DEV-14 Fix the login page.md",
  undo: { kind: "delete", nodeId: "n-dev-14" },
};
const guide = { tool: "update_instructions", text: "Changed the Guide for Acme Studio", path: null, undo: { kind: "instructions", scope: "workspace", version: 3 } };

describe("reading action.done", () => {
  it("reads each kind of undo", () => {
    expect(parseDoneAction(4, restored)).toEqual({ seq: 4, ...restored });
    expect(parseDoneAction(5, created)).toEqual({ seq: 5, ...created });
    expect(parseDoneAction(6, guide)).toEqual({ seq: 6, ...guide });
  });

  it("is read field by field, never trusted", () => {
    // Not a tool that comes back as done, or no words to show: no line.
    expect(parseDoneAction(1, { ...restored, tool: "delete_chat" })).toBeNull();
    expect(parseDoneAction(1, { ...restored, text: "  " })).toBeNull();
    expect(parseDoneAction(1, null)).toBeNull();
    expect(parseDoneAction(1, [restored])).toBeNull();
    // An undo it can't read: the line shows, with no Undo.
    expect(parseDoneAction(1, { ...restored, undo: { kind: "restore", nodeId: "n", version: 0 } })?.undo).toBeNull();
    expect(parseDoneAction(1, { ...restored, undo: { kind: "restore", version: 3 } })?.undo).toBeNull();
    expect(parseDoneAction(1, { ...restored, undo: { kind: "drop_table" } })?.undo).toBeNull();
    expect(parseDoneAction(1, { ...guide, undo: { kind: "instructions", scope: "personal", version: 2 } })?.undo).toBeNull();
    expect(parseDoneAction(1, { ...restored, undo: undefined })?.undo).toBeNull();
    expect(parseDoneAction(1, { ...restored, path: 3 })?.path).toBeNull();
  });

  it("keeps one line per event, in order", () => {
    const first = parseDoneAction(3, restored)!;
    const second = parseDoneAction(2, created)!;
    const list = withDoneAction(withDoneAction([], first), second);
    expect(list.map((action) => action.seq)).toEqual([2, 3]);
    expect(withDoneAction(list, first)).toHaveLength(2);
  });
});

describe("undo", () => {
  const PRICES = "# Pricing\n\nOne plan.\n";
  const later = "\nRiley's own line.\n";

  /** The line's Undo, as the app does it (features/changes), with files in memory. */
  function clicks(files: FakeFiles) {
    const told: UndoMessage[] = [];
    const asked: UndoQuestion[] = [];
    const storage = fileStorage(files.client, files.moveTicket);
    const deps: UndoDeps = {
      storageOf: () => storage,
      me: alex.userId,
      canWrite: () => true,
      // The run may still be going: this line is something it has done.
      agentAt: () => "Otterflo",
      isUnsaved: () => false,
      isDeleted: () => false,
      inside: () => [],
      show: () => {},
      during: (_kind, _node, write) => write(),
      ask: async (question) => {
        asked.push(question);
        return true;
      },
      tell: (message) => told.push(message),
      seeBoth: () => {},
      wait: async () => {},
    };
    return { told, asked, undo: (raw: unknown) => undoChanges([changeOfDone(parseDoneAction(1, raw)!)!], deps, { whileWorking: true }) };
  }

  it("brings back the version before, and never writes over what someone changed later", async () => {
    const files = new FakeFiles().folder("Marketing").file("n-pricing", PRICES, { name: "pricing.md" });
    files.save("n-pricing", PRICES.replace("One plan.", "Two plans."), agent);
    const line = { ...restored, undo: { kind: "restore", nodeId: "n-pricing", version: 1 } };
    const { undo, told } = clicks(files);
    await undo(line);
    expect(files.text("n-pricing")).toBe(PRICES);

    // Again, with Riley writing after the agent.
    files.save("n-pricing", PRICES.replace("One plan.", "Three plans."), agent);
    files.save("n-pricing", PRICES.replace("One plan.", "Three plans.") + later, riley);
    await undo({ ...line, undo: { ...line.undo, version: 3 } });
    expect(files.text("n-pricing")).toBe(PRICES + later);
    expect(told.map(({ title }) => title)).toEqual(["Undid it in pricing.md", "Undid it in pricing.md"]);
  });

  it("puts a changed task back, whatever was written in it since", async () => {
    const task = "---\nid: DEV-14\nstatus: todo\n---\n\nFix the login page.\n";
    const files = new FakeFiles().folder("Marketing", null, "Development").folder("tasks", "Marketing").file("n-dev-14", task, { name: "DEV-14 Fix the login page.md", parentId: "tasks" });
    files.save("n-dev-14", task.replace("todo", "done"), agent);
    files.save("n-dev-14", task.replace("todo", "done") + later, riley);
    const { undo } = clicks(files);
    await undo({ tool: "update_task", text: "Moved DEV-14 to Done", path: null, undo: { kind: "restore", nodeId: "n-dev-14", version: 1 } });
    expect(files.text("n-dev-14")).toBe(task + later);
  });

  it("asks before it deletes what the agent made, and names who changed it since", async () => {
    const files = new FakeFiles().folder("Marketing", null, "Development").file("n-dev-14", "Fix the login page.\n", { name: "DEV-14 Fix the login page.md", by: agent });
    const { undo, asked } = clicks(files);
    files.save("n-dev-14", "Fix the login page.\n\nIt is the cookie.\n", riley);
    await undo(created);
    expect(asked).toMatchObject([{ title: "Delete DEV-14 Fix the login page.md?", text: "Riley Moore changed it since. You can bring it back." }]);
    expect(files.text("n-dev-14")).toBeNull();
    await undo(created);
    expect(files.calls.filter((call) => call.startsWith("deleteNode"))).toHaveLength(1);
  });

  it("names the change to the workspace's Guide, and has no Undo for its first version", () => {
    expect(changeOfDone(parseDoneAction(1, guide)!)).toEqual(guideChange(3));
    expect(changeOfDone(parseDoneAction(1, { ...guide, undo: { ...guide.undo, version: 0 } })!)).toBeNull();
    expect(changeOfDone(parseDoneAction(1, { ...restored, undo: null })!)).toBeNull();
  });
});

describe("in a run", () => {
  const events = (raw: Array<[string, Record<string, unknown>]>) =>
    raw.map(([type, data], index) => parseRunEvent(type, { seq: index + 1, ...data })).filter((event): event is RunEvent => event !== null);

  it("stands as its own line below the work line it was done in, never folded into it", () => {
    const state = applyRunEvents(
      emptyRunState("run-1"),
      events([
        ["step.started", { stepId: "s1", tool: { name: "restore_version", server: "otterflo" }, title: "Restore pricing.md" }],
        ["step.finished", { stepId: "s1", status: "ok", summary: "Done" }],
        ["action.done", restored],
        ["action.done", { tool: "nope", text: "x" }],
        ["message.completed", { messageId: "m1", text: "I put the old prices back." }],
        ["action.done", created],
      ]),
    );
    const pieces = runPieces(state);
    expect(pieces.map((piece) => piece.kind)).toEqual(["work", "done", "text", "done"]);
    const shown = pieces.filter((piece) => piece.kind === "done").map((piece) => (piece.kind === "done" ? piece.action.text : ""));
    expect(shown).toEqual(["Restored pricing.md to version 12", "Created DEV-14 Fix the login page"]);
  });

  it("shows on a task's run card", () => {
    let view = applyRunEvent(emptyRunView, "action.done", { seq: 3, ...created });
    view = applyRunEvent(view, "action.done", { seq: 3, ...created });
    view = applyRunEvent(view, "action.done", { seq: 4, tool: "update_task", text: "Moved DEV-14 to Done", path: null, undo: { kind: "restore", nodeId: "n-dev-14", version: 2 } });
    expect(view.done.map((action) => [action.seq, action.text])).toEqual([
      [3, "Created DEV-14 Fix the login page"],
      [4, "Moved DEV-14 to Done"],
    ]);
  });
});

describe("an image an agent made (generate_image, contracts/model-routing.md, \"Images\")", () => {
  const image = { nodeId: "n-hero", mediaType: "image/png", size: 1_234_567, width: 2048, height: 1152 };
  const generated = { tool: "generate_image", text: "Generated hero.png", path: "/Marketing/hero.png", undo: { kind: "delete", nodeId: "n-hero" }, image };

  it("reads its line, its Undo and the image its preview shows", () => {
    expect(parseDoneAction(9, generated)).toEqual({ seq: 9, ...generated });
    // No image, or one that isn't: the line alone.
    expect(parseDoneAction(9, { ...generated, image: undefined })).toEqual({ seq: 9, ...generated, image: undefined });
    expect(parseDoneAction(9, { ...generated, image: { ...image, mediaType: "image/svg+xml" } })).not.toHaveProperty("image");
    expect(parseDoneAction(9, { ...generated, image: { ...image, size: -1 } })).not.toHaveProperty("image");
    // Only generate_image's line has one.
    expect(parseDoneAction(9, { ...restored, image })).not.toHaveProperty("image");
    expect(parseDoneAction(9, { ...generated, image: { ...image, width: 0 } })?.image?.width).toBeNull();
  });

  it("reads an image in a chat's own files with that chat's files token", () => {
    expect(chatOfFilesPath("/Chat files 0193F2AA-0000-4000-8000-000000000001/Image 2026-12-09 at 18.42.07.png")).toBe("0193f2aa-0000-4000-8000-000000000001");
    expect(chatOfFilesPath("/Marketing/hero.png")).toBeNull();
    expect(chatOfFilesPath(null)).toBeNull();
  });
});

describe("a routine an agent made or changed", () => {
  const item = { kind: "routine", id: "r-digest", change: "created", name: "Weekly bug digest" };
  const made = { tool: "create_routine", text: "Made a routine", path: null, undo: null, item };

  it("says which routine, by its name now", () => {
    expect(parseDoneAction(5, made)).toEqual({ seq: 5, ...made });
    expect(parseDoneAction(6, { ...made, tool: "update_routine", text: "Changed a routine", item: { ...item, change: "changed" } })?.item).toEqual({ ...item, change: "changed" });
    // It has its own way back, on its page: nothing here undoes it.
    expect(changeOfDone(parseDoneAction(5, made)!)).toBeNull();
  });

  it("is nothing at all for someone who can't open the routine", () => {
    expect(parseDoneAction(5, { tool: "create_routine", hidden: true })).toBeNull();
    expect(parseDoneAction(5, { tool: "update_routine", hidden: true })).toBeNull();
  });

  it("is read field by field too", () => {
    expect(parseDoneAction(5, { ...made, item: { ...item, name: " " } })).not.toHaveProperty("item");
    expect(parseDoneAction(5, { ...made, item: { ...item, kind: "plugin" } })).not.toHaveProperty("item");
    expect(parseDoneAction(5, { ...made, item: { ...item, change: "deleted" } })).not.toHaveProperty("item");
    expect(parseDoneAction(5, { ...restored, item })).not.toHaveProperty("item");
  });
});

describe("the rules an agent changed for an app account", () => {
  const item = { kind: "account", id: "acc-slack", change: "changed", name: "Acme Slack" };
  const changed = { tool: "change_plugin_rules", text: "Changed what agents may do", path: null, undo: null, item };

  it("say whose, and open its page", () => {
    const action = parseDoneAction(7, changed)!;
    expect(action).toEqual({ seq: 7, ...changed });
    expect(openItemOf(action.item!)).toEqual({ kind: "account", account: { id: "acc-slack" } });
    // Its page changes them back: nothing here undoes it.
    expect(changeOfDone(action)).toBeNull();
  });

  it("are nothing at all for someone who can't use the account", () => {
    expect(parseDoneAction(7, { tool: "change_plugin_rules", hidden: true })).toBeNull();
  });

  it("are never a routine, nor a routine an account", () => {
    expect(parseDoneAction(7, { ...changed, item: { ...item, kind: "routine" } })).not.toHaveProperty("item");
    expect(parseDoneAction(7, { ...changed, tool: "update_routine" })).not.toHaveProperty("item");
  });
});
