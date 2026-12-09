import { describe, expect, it } from "vitest";
import type { Message } from "@/lib/api/types";
import { chatTimeline, withNotes } from "../timeline";
import { notesByItem } from "@/features/tasks/task-activity";

/*
 * Memory and skill lines in a chat (contracts/memory.md, "The chat line"; contracts/skills.md, "In
 * chats and tasks"): a line from a run goes right after that run; any other after what came
 * before it.
 */

const message = (id: string, role: "user" | "assistant", at: string, runId: string | null = null): Message =>
  ({ id, role, content: id, createdAt: at, runId, author: { userId: "u", name: "Alex Morgan", agent: null } }) as unknown as Message;

const history = [
  message("m1", "user", "2026-12-08T10:00:00Z", "r1"),
  message("a1", "assistant", "2026-12-08T10:01:00Z", "r1"),
  message("m2", "user", "2026-12-08T11:00:00Z", "r2"),
  message("a2", "assistant", "2026-12-08T11:01:00Z", "r2"),
];

describe("the chat's lines", () => {
  it("puts a run's line after its run, and others by time", () => {
    const items = withNotes(chatTimeline(history), [
      { key: "late", at: "2026-12-08T12:00:00Z", runId: null },
      { key: "first-run", at: "2026-12-08T11:30:00Z", runId: "r1" },
      { key: "between", at: "2026-12-08T10:30:00Z", runId: null },
    ]);
    expect(items.map((item) => item.key)).toEqual(["m1", "run-r1", "note-between", "note-first-run", "m2", "run-r2", "note-late"]);
  });

  it("leaves the timeline as it was without lines", () => {
    expect(withNotes(chatTimeline(history), []).map((item) => item.key)).toEqual(["m1", "run-r1", "m2", "run-r2"]);
  });
});

describe("a task's lines", () => {
  it("places each after the last activity before it, or before them all", () => {
    const items = [{ at: "2026-12-08T10:00:00Z" }, { at: "2026-12-08T11:00:00Z" }];
    const { before, after } = notesByItem(items, [
      { key: "early", at: "2026-12-08T09:00:00Z" },
      { key: "mid", at: "2026-12-08T10:30:00Z" },
      { key: "end", at: "2026-12-08T12:00:00Z" },
    ]);
    expect(before.map((note) => note.key)).toEqual(["early"]);
    expect(after.get(0)?.map((note) => note.key)).toEqual(["mid"]);
    expect(after.get(1)?.map((note) => note.key)).toEqual(["end"]);
  });
});
