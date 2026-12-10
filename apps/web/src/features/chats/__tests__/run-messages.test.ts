import { describe, expect, it } from "vitest";
import type { Message } from "@/lib/api/types";
import { composerKeyAction } from "../keys";
import { applyRunEvents, emptyRunState } from "../run-state";
import { parseRunEvent, type RunEvent } from "../run-types";
import { canRemoveWaiting, deliveriesChanged, deliveryLabel, HELD_LABEL, isWaitingMessage, sendRoute, sendsIntoRun, waitingLabel, waitingMessages } from "../run-messages";
import { sessionLog } from "../session/posts";
import { chatTimeline } from "../timeline";
import { runPieces } from "../work-lines";

/*
 * Messages a person sends while an agent works (contracts/agent-runs.md, "Messages while a run
 * works"): how they go out, how they wait at the bottom of the chat, and where they show once the
 * agent has them.
 */

const ALEX = { userId: "u-alex", name: "Alex Morgan" };

function message(partial: Partial<Message> & Pick<Message, "id" | "role">): Message {
  return {
    chatId: "chat-1",
    content: partial.role === "user" ? "Hello" : "Hi there",
    attachments: [],
    author: { userId: ALEX.userId, agent: partial.role === "assistant" ? { id: "otterflo", name: "Otterflo" } : null, name: ALEX.name },
    runId: null,
    createdAt: "2026-12-09T09:00:00.000Z",
    ...partial,
  };
}

function events(...raw: Array<[string, Record<string, unknown>]>): RunEvent[] {
  return raw.map(([type, data], index) => parseRunEvent(type, { seq: index + 1, ...data })).filter((event): event is RunEvent => event !== null);
}

describe("sending while an agent works", () => {
  it("goes to the chat when nothing works there, else to the run: Enter steers, the queue control follows up", () => {
    expect(sendRoute(null, false, undefined)).toEqual({ kind: "chat" });
    expect(sendRoute("r1", false, "follow_up")).toEqual({ kind: "chat" });
    // A run going whose id isn't known yet: the chat takes it, as before.
    expect(sendRoute(null, true, "steer")).toEqual({ kind: "chat" });
    expect(sendRoute("r1", true, undefined)).toEqual({ kind: "run", runId: "r1", delivery: "steer" });
    expect(sendRoute("r1", true, "follow_up")).toEqual({ kind: "run", runId: "r1", delivery: "follow_up" });
  });

  it("queues with ⌥↵, sends with ↵, and leaves ⌥⌘↵ to the approval keys", () => {
    const press = (mods: { altKey?: boolean; metaKey?: boolean; shiftKey?: boolean }) => ({
      key: "Enter",
      code: "Enter",
      metaKey: false,
      ctrlKey: false,
      altKey: false,
      shiftKey: false,
      isComposing: false,
      ...mods,
    });
    const working = { mentionOpen: false, running: true };
    expect(composerKeyAction(press({}), working)).toBe("send");
    expect(composerKeyAction(press({ altKey: true }), working)).toBe("queue");
    expect(composerKeyAction(press({ altKey: true, metaKey: true }), working)).toBeNull();
    expect(composerKeyAction(press({ altKey: true, shiftKey: true }), working)).toBeNull();
    // With no agent at work, ⌥↵ stays the field's.
    expect(composerKeyAction(press({ altKey: true }), { mentionOpen: false })).toBeNull();
  });
});

describe("messages waiting for the agent", () => {
  it("labels each by how it goes: sent while working, or queued", () => {
    expect(deliveryLabel("steer")).toBe("Sent while working");
    expect(deliveryLabel("follow_up")).toBe("Queued");
    // Into the run: steers or queues.
    expect(waitingLabel({ runId: "r1", delivery: { mode: "steer", state: "queued" } })).toBe("Sent while working");
    expect(waitingLabel({ runId: "r1", delivery: { mode: "follow_up", state: "queued" } })).toBe("Queued");
    // Held for the next run (someone else's, or a key's): it only waits, whatever was chosen.
    expect(waitingLabel({ runId: null, delivery: { mode: "steer", state: "queued" } })).toBe(HELD_LABEL);
    expect(HELD_LABEL).toBe("Starts the next run");
  });

  it("sends into the run only its own person's message; anyone else's waits for the next run", () => {
    const run = { startedBy: { userId: "u-alex" } };
    expect(sendsIntoRun(run, "u-alex")).toBe(true);
    expect(sendsIntoRun(run, "u-sam")).toBe(false);
    // Not loaded yet: the API decides.
    expect(sendsIntoRun(null, "u-sam")).toBe(true);
  });

  it("lets only its sender take a waiting message back, and only while they can write in the chat", () => {
    const waiting = message({ id: "q1", role: "user", runId: "r1", delivery: { mode: "follow_up", state: "queued" } });
    const sender = waiting.author.userId!;
    expect(canRemoveWaiting(waiting, sender, false)).toBe(true);
    // Read only (shared to view): never.
    expect(canRemoveWaiting(waiting, sender, true)).toBe(false);
    expect(canRemoveWaiting(waiting, "someone-else", false)).toBe(false);
    // Delivered: too late.
    expect(canRemoveWaiting({ ...waiting, delivery: { mode: "follow_up", state: "delivered" } }, sender, false)).toBe(false);
  });

  it("lists those the agent doesn't have yet, in the order they were sent", () => {
    const later = message({ id: "q2", role: "user", runId: "r1", delivery: { mode: "steer", state: "queued" }, createdAt: "2026-12-09T09:02:00.000Z" });
    const earlier = message({ id: "q1", role: "user", runId: null, delivery: { mode: "follow_up", state: "queued" }, createdAt: "2026-12-09T09:01:00.000Z" });
    const delivered = message({ id: "d1", role: "user", runId: "r1", delivery: { mode: "steer", state: "delivered" } });
    const plain = message({ id: "m1", role: "user", runId: "r1" });
    expect(waitingMessages([plain, later, delivered, earlier]).map((item) => item.id)).toEqual(["q1", "q2"]);
    expect(isWaitingMessage(delivered)).toBe(false);
    // An older server sends no `delivery`: nothing waits.
    expect(isWaitingMessage({})).toBe(false);
  });

  it("keeps waiting messages out of the timeline, and folds a delivered one into the run it reached", () => {
    const items = chatTimeline([
      message({ id: "m1", role: "user", runId: "r1" }),
      message({ id: "a1", role: "assistant", runId: "r1", content: "Reading the plan." }),
      message({ id: "d1", role: "user", runId: "r1", content: "Use the Q4 numbers.", delivery: { mode: "steer", state: "delivered" } }),
      message({ id: "q1", role: "user", runId: "r1", content: "Then a summary.", delivery: { mode: "follow_up", state: "queued" } }),
      message({ id: "h1", role: "user", runId: null, content: "Sam's question.", delivery: { mode: "steer", state: "queued" } }),
    ]);
    expect(items.map((item) => item.key)).toEqual(["m1", "run-r1"]);
    const run = items[1];
    expect(run?.kind === "run" && run.sent.map((item) => item.id)).toEqual(["d1"]);
  });

  it("starts a run's place in the timeline with a held message that started the next run", () => {
    const items = chatTimeline([
      message({ id: "m1", role: "user", runId: "r1" }),
      message({ id: "h1", role: "user", runId: "r2", delivery: { mode: "follow_up", state: "delivered" }, createdAt: "2026-12-09T09:05:00.000Z" }),
    ]);
    expect(items.map((item) => item.key)).toEqual(["m1", "run-r1", "h1", "run-r2"]);
  });
});

describe("the run's message events", () => {
  it("reads the three events and drops what the contract doesn't say", () => {
    expect(parseRunEvent("message.queued", { seq: 1, messageId: "q1", delivery: "follow_up", text: "Then a summary.", author: ALEX })).toEqual({
      type: "message.queued",
      seq: 1,
      messageId: "q1",
      delivery: "follow_up",
      text: "Then a summary.",
      author: ALEX,
    });
    expect(parseRunEvent("message.delivered", { seq: 2, messageId: "q1", delivery: "steer", via: "steer" })).toEqual({
      type: "message.delivered",
      seq: 2,
      messageId: "q1",
      delivery: "steer",
      via: "steer",
      text: null,
      author: null,
    });
    expect(parseRunEvent("message.removed", { seq: 3, messageId: "q1" })).toEqual({ type: "message.removed", seq: 3, messageId: "q1" });
    expect(parseRunEvent("message.queued", { seq: 4, messageId: "q1", delivery: "later" })).toBeNull();
    expect(parseRunEvent("message.removed", { seq: 5 })).toBeNull();
  });

  it("tracks each message's state, and shows a delivered one where the agent got it, once", () => {
    const state = applyRunEvents(
      emptyRunState("r1"),
      events(
        ["message.delta", { text: "Reading the plan." }],
        ["message.queued", { messageId: "q1", delivery: "steer", text: "Use the Q4 numbers.", author: ALEX }],
        ["message.queued", { messageId: "q2", delivery: "follow_up", text: "Then a summary.", author: ALEX }],
        ["message.completed", { text: "Reading the plan.", messageId: null }],
        ["message.delivered", { messageId: "q1", delivery: "steer", via: "steer", text: "Use the Q4 numbers.", author: ALEX }],
        ["message.delta", { text: "Switching to Q4." }],
        ["message.removed", { messageId: "q2" }],
      ),
    );
    expect(state.deliveries).toEqual({ q1: "delivered", q2: "removed" });
    expect(state.blocks.map((block) => block.kind)).toEqual(["text", "message", "text"]);
    // A delivered message closes the agent's words before it: the chat shows them on either side.
    const pieces = runPieces(state);
    expect(pieces.map((piece) => piece.kind)).toEqual(["text", "message", "text"]);
    expect(sessionLog(state, "Otterflo")).toContain("Alex Morgan:\n> Use the Q4 numbers.");
  });

  it("asks the chat to read its messages again only when a message moved on", () => {
    expect(deliveriesChanged(undefined, undefined)).toBe(false);
    expect(deliveriesChanged(undefined, { q1: "queued" })).toBe(true);
    expect(deliveriesChanged({ q1: "queued" }, { q1: "queued" })).toBe(false);
    expect(deliveriesChanged({ q1: "queued" }, { q1: "delivered" })).toBe(true);
  });
});
