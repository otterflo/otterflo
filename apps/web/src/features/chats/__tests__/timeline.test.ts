import { describe, expect, it } from "vitest";
import type { Message } from "@/lib/api/types";
import { mentionAt, removeMention } from "../mention";
import { chatRunId, chatTimeline, dayLines, itemAt, latestRunId, titleFromMessage } from "../timeline";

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

describe("the lines between days", () => {
  const now = new Date(2026, 11, 27, 9, 30);
  const at = (day: number, hour = 9, minute = 0) => new Date(2026, 11, day, hour, minute).toISOString();
  const lines = (...entries: Array<string | null>) => [...dayLines(entries.map((time, index) => ({ key: `k${index}`, at: time })), now)];

  it("stand over the first of each day", () => {
    expect(lines(at(18), at(18, 15), at(25), at(27), at(27, 9, 12))).toEqual([
      ["k0", "December 18"],
      ["k2", "Friday"],
      ["k3", "Today"],
    ]);
  });

  it("aren't there while everything is from today, by this computer's clock or the server's", () => {
    expect(lines(at(27, 0, 1), at(27))).toEqual([]);
    expect(lines(at(27), new Date(now.getTime() + 60_000).toISOString())).toEqual([]);
    expect(lines()).toEqual([]);
  });

  it("name the one day a chat is from", () => {
    expect(lines(at(26), at(26, 23, 59))).toEqual([["k0", "Saturday"]]);
  });

  it("never go back: what comes later with an earlier date, or none, gets none", () => {
    expect(lines(at(25), null, at(27), at(26), "not a date", at(27, 9, 1))).toEqual([
      ["k0", "Friday"],
      ["k2", "Today"],
    ]);
  });

  it("goes by when a run was asked for, not when it answered", () => {
    const [, run] = chatTimeline([
      message({ id: "m1", role: "user", runId: "r1", createdAt: at(26, 23, 58) }),
      message({ id: "m2", role: "assistant", runId: "r1", createdAt: at(27, 0, 4) }),
    ]);
    expect(itemAt(run!)).toBe(at(26, 23, 58));
  });
});

describe("@ mentions", () => {
  it("finds the name typed after an @ at the caret", () => {
    expect(mentionAt("Summarize @plan", 15)).toEqual({ start: 10, end: 15, query: "plan" });
    expect(mentionAt("@", 1)).toEqual({ start: 0, end: 1, query: "" });
    expect(mentionAt("Summarize @plan please", 22)).toBeNull();
    expect(mentionAt("mail me at alex@acme.example", 24)).toBeNull();
  });

  it("takes the mention out once a file is picked", () => {
    expect(removeMention("Summarize @pla and send", { start: 10, end: 14, query: "pla" })).toEqual({ text: "Summarize and send", caret: 10 });
  });
});
