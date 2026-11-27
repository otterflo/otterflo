import { describe, expect, it } from "vitest";
import type { Message } from "@/lib/api/types";
import { mentionAt, removeMention } from "../mention";
import { chatRunId, chatTimeline, latestRunId, titleFromMessage } from "../timeline";

function message(partial: Partial<Message> & Pick<Message, "id" | "role">): Message {
  return {
    chatId: "chat-1",
    content: partial.role === "user" ? "Hello" : "Hi there",
    attachments: [],
    author: { userId: "u_alex", agent: partial.role === "assistant" ? { id: "otterflo", name: "Otterflo" } : null, name: "Alex Morgan" },
    runId: null,
    createdAt: "2026-11-22T09:00:00.000Z",
    ...partial,
  };
}

describe("chat timeline", () => {
  it("puts each run right after the message that started it, with the agent's replies", () => {
    const items = chatTimeline([
      message({ id: "m1", role: "user", runId: "r1" }),
      message({ id: "m2", role: "assistant", runId: "r1", content: "Asking first." }),
      message({ id: "m3", role: "assistant", runId: "r1", content: "Done." }),
      message({ id: "m4", role: "user" }),
      message({ id: "m5", role: "user", runId: "r2" }),
    ]);
    expect(items.map((item) => item.key)).toEqual(["m1", "run-r1", "m4", "m5", "run-r2"]);
    const first = items[1];
    expect(first?.kind === "run" && first.replies.map((reply) => reply.id)).toEqual(["m2", "m3"]);
    expect(latestRunId([message({ id: "m1", role: "user", runId: "r1" }), message({ id: "m4", role: "user" })])).toBe("r1");
  });

  it("finds the run Stop (⌘.) acts on: the newest message's, else the chat's active run", () => {
    const going = { activeRun: { id: "r9", status: "running" as const } };
    expect(chatRunId([message({ id: "m1", role: "user", runId: "r1" })], going)).toBe("r1");
    // Before the messages load, maximized or not, the chat's own word decides.
    expect(chatRunId(undefined, going)).toBe("r9");
    expect(chatRunId([], { activeRun: null })).toBeNull();
    expect(chatRunId(undefined, undefined)).toBeNull();
  });

  it("keeps agent messages without a run, from older servers", () => {
    const items = chatTimeline([message({ id: "m1", role: "user" }), message({ id: "m2", role: "assistant" })]);
    expect(items.map((item) => item.kind)).toEqual(["user", "agent"]);
  });

  it("titles a chat from its first line, cut at a word", () => {
    expect(titleFromMessage("Draft the Q4 launch plan\nUse the dates")).toBe("Draft the Q4 launch plan");
    expect(titleFromMessage("Draft the Q4 launch plan in launch-plan.md. Use the dates from Q4 roadmap.md and last month's churn")).toBe(
      "Draft the Q4 launch plan in launch-plan.md. Use the dates…",
    );
  });
});

describe("@ mentions", () => {
  it("finds the name typed after an @ at the caret", () => {
    expect(mentionAt("Summarize @plan", 15)).toEqual({ start: 10, end: 15, query: "plan" });
    expect(mentionAt("@", 1)).toEqual({ start: 0, end: 1, query: "" });
    expect(mentionAt("Summarize @plan please", 22)).toBeNull();
    expect(mentionAt("mail me at alex@northwind.example", 29)).toBeNull();
  });

  it("takes the mention out once a file is picked", () => {
    expect(removeMention("Summarize @pla and send", { start: 10, end: 14, query: "pla" })).toEqual({ text: "Summarize and send", caret: 10 });
  });
});
