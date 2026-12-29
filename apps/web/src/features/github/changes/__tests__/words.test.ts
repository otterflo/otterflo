import { describe, expect, it } from "vitest";
import { UNDO_CONFLICT, UNDO_DONE } from "../fixtures";
import type { TurnUndo } from "../types";
import { onlyPersonCanUndo, undoLine, undoQuestion, undone } from "../words";

describe("the words (States and words)", () => {
  const undo = (patch: Partial<TurnUndo>): TurnUndo => ({ ...UNDO_DONE, ...patch });

  it("says each state as the spec does", () => {
    expect(undoLine(undo({ state: "pending", mode: "revert" }))).toBe("Undoing…");
    expect(undoLine(undo({ state: "pending", mode: "drop" }))).toBe("Undone · dropped before the push");
    expect(undoLine(undo({ state: "done", mode: "revert" }))).toBe("Undone · reverted in 9c1d2e4");
    expect(undoLine(undo({ state: "done", mode: "drop" }))).toBe("Undone · dropped before the push");
    expect(undoLine(UNDO_CONFLICT)).toBe("Couldn't undo: later changes touched the same lines in src/middleware/rate-limit.ts.");
    expect(undoLine(undo({ state: "failed", message: null }))).toBe("Otterflo couldn't undo this now. Try again in a minute.");
    expect(undoLine(undo({ state: "moot" }))).toBe("Undone · these changes were never pushed");
  });

  it("knows which states took the turn away", () => {
    expect(undone(undo({ state: "done" }))).toBe(true);
    expect(undone(undo({ state: "pending", mode: "drop" }))).toBe(true);
    expect(undone(undo({ state: "pending", mode: "revert" }))).toBe(false);
    expect(undone(undo({ state: "conflict" }))).toBe(false);
    expect(undone(null)).toBe(false);
  });

  it("asks before undoing, in the spec's words", () => {
    expect(undoQuestion({ repo: "acme/api", branch: "otterflo/chat-rate-limit", mode: "revert", files: 3 })).toEqual({
      title: "Undo this turn in acme/api?",
      description: "Adds a commit to otterflo/chat-rate-limit that reverses this turn's 3 files. Nothing else changes.",
    });
    expect(undoQuestion({ repo: "acme/api", branch: "b", mode: "drop", files: 1 }).description).toBe("Drops this turn's changes to 1 file. They were never pushed.");
    expect(onlyPersonCanUndo("Alex Morgan")).toBe("Only Alex Morgan can undo their run's changes.");
  });
});
