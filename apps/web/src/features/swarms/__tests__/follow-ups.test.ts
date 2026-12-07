import { describe, expect, it } from "vitest";
import { applyRunEvents, emptyRunState } from "@/features/chats/run-state";
import { parseRunEvent, type RunEvent } from "@/features/chats/run-types";
import { sessionLog } from "@/features/chats/session/posts";
import { runPieces } from "@/features/chats/work-lines";
import { followUpAuthor, followUpNote, parseFollowUp } from "../follow-ups";

const event = (type: string, data: Record<string, unknown>): RunEvent => {
  const parsed = parseRunEvent(type, data);
  if (!parsed) throw new Error(`${type} didn't parse`);
  return parsed;
};

const FROM = { runId: "run-lead", agent: { id: "claude-code", name: "Claude Code" } };

describe("a lead's messages to an agent it started", () => {
  it("parse from the agent's own events", () => {
    expect(event("run.follow_up", { seq: 7, from: FROM, text: "Leave the table alone.", mode: "queue", at: "2026-12-06T10:05:00Z" })).toMatchObject({
      type: "run.follow_up",
      seq: 7,
      from: FROM,
      text: "Leave the table alone.",
      mode: "queue",
    });
    // A local agent's swarm has no lead run.
    expect(parseFollowUp(3, { from: { runId: null, agent: { id: "codex", name: "Codex" } }, text: "Use the new copy", mode: "interrupt" })).toEqual({
      type: "run.follow_up",
      seq: 3,
      from: { runId: null, agent: { id: "codex", name: "Codex" } },
      text: "Use the new copy",
      mode: "interrupt",
    });
  });

  it("drop what the contract doesn't say", () => {
    expect(parseRunEvent("run.follow_up", { seq: 7, from: FROM, text: "  " })).toBeNull();
    expect(parseRunEvent("run.follow_up", { seq: 7, from: { runId: "x" }, text: "Hi" })).toBeNull();
    expect(parseFollowUp(1, { from: FROM, text: "Hi", mode: "sideways" })?.mode).toBe("queue");
  });

  it("stand in the session where they came in, between the agent's own steps", () => {
    const state = applyRunEvents(emptyRunState("run-DEV-13"), [
      event("step.started", { seq: 1, stepId: "s1", tool: { name: "read_file", server: "otterflo" }, title: "Read brief.md" }),
      event("step.finished", { seq: 2, stepId: "s1", status: "ok", summary: null }),
      event("run.follow_up", { seq: 3, from: FROM, text: "Leave the table alone.", mode: "interrupt", at: "2026-12-06T10:05:00Z" }),
      event("message.delta", { seq: 4, text: "Understood." }),
    ]);
    expect(state.blocks.map((block) => block.kind)).toEqual(["steps", "follow_up", "text"]);
    expect(state.blocks[1]).toMatchObject({ kind: "follow_up", key: "follow-up-3", text: "Leave the table alone.", mode: "interrupt", at: Date.parse("2026-12-06T10:05:00Z") });
    // A repeat of the same event changes nothing.
    expect(applyRunEvents(state, [event("run.follow_up", { seq: 3, from: FROM, text: "Leave the table alone.", mode: "interrupt" })]).blocks).toHaveLength(3);
  });

  it("say who and how in the session and its log, never in a chat's lines", () => {
    expect(followUpAuthor(FROM)).toBe("Claude Code (lead)");
    expect(followUpAuthor({ agent: { id: "x", name: " " } })).toBe("Its lead");
    expect(followUpNote("interrupt")).toBe("Cut in");
    expect(followUpNote("queue")).toBeNull();
    const state = applyRunEvents(emptyRunState("run-DEV-13"), [event("run.follow_up", { seq: 1, from: FROM, text: "Two lines\nhere", mode: "interrupt" })]);
    expect(sessionLog(state, "OpenCode")).toBe("Claude Code (lead) (cut in):\n> Two lines\n> here");
    expect(runPieces(state).some((piece) => piece.kind !== "work")).toBe(false);
  });
});
