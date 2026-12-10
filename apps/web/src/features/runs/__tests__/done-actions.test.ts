import { describe, expect, it, vi } from "vitest";
import { applyRunEvents, emptyRunState } from "@/features/chats/run-state";
import { parseRunEvent, type RunEvent } from "@/features/chats/run-types";
import { runPieces } from "@/features/chats/work-lines";
import { applyRunEvent, emptyRunView } from "@/features/tasks/run-events";
import { chatOfFilesPath, parseDoneAction, undoDone, withDoneAction, type UndoDeps } from "../done-actions";

/*
 * `action.done` (contracts/agent-runs.md, "Events"): what an agent did on its own in Auto that can
 * be undone, read field by field, shown as its own line below the work line, and undone with the
 * workspace's file actions or the Guide's restore.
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
  const deps = (): UndoDeps & { calls: string[] } => {
    const calls: string[] = [];
    return {
      calls,
      restore: vi.fn(async (nodeId: string, version: number) => {
        calls.push(`restore ${nodeId} ${version}`);
        return true;
      }),
      remove: vi.fn(async (nodeId: string) => {
        calls.push(`remove ${nodeId}`);
        return true;
      }),
      restoreInstructions: vi.fn(async (version: number) => {
        calls.push(`guide ${version}`);
      }),
    };
  };

  it("brings back a version, deletes a task it made, or brings back the Guide's version", async () => {
    const used = deps();
    expect(await undoDone(parseDoneAction(1, restored)!.undo!, used)).toBe(true);
    expect(await undoDone(parseDoneAction(2, created)!.undo!, used)).toBe(true);
    expect(await undoDone(parseDoneAction(3, guide)!.undo!, used)).toBe(true);
    expect(used.calls).toEqual(["restore n-pricing 14", "remove n-dev-14", "guide 3"]);
  });

  it("says when it couldn't, and passes on the Guide's error", async () => {
    const used = deps();
    used.restore = vi.fn(async () => false);
    expect(await undoDone(parseDoneAction(1, restored)!.undo!, used)).toBe(false);
    used.restoreInstructions = vi.fn(async () => {
      throw new Error("Only owners and admins can change the workspace's Guide.");
    });
    await expect(undoDone(parseDoneAction(3, guide)!.undo!, used)).rejects.toThrow("Only owners and admins");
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

