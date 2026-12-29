import { describe, expect, it } from "vitest";
import type { ChatRun } from "@/features/side-panel/chat-line";
import type { Chat } from "@/lib/api/types";
import { NO_RECENT_CHATS, type RecentChats } from "../recent-chats";
import { agentMark, recentShown } from "../recent-menu";

/* The chats somebody had open, in the menu of the chat's title: which ones it lists, and the mark of an agent on one. */

const [BLAKE, CASEY] = ["u-blake", "u-casey"];
const chat = (id: string, activeRun: Chat["activeRun"] = null) => ({ id, title: id, activeRun }) as Chat;
const had = (...ids: string[]): RecentChats => ({ ...NO_RECENT_CHATS, chats: ids.map((id, index) => ({ id, usedAt: 100 - index, own: true })) });

describe("the list", () => {
  it("has the last eight, the last one first, without the one on screen or one that isn't theirs any more", () => {
    const ids = Array.from({ length: 11 }, (_, index) => `c${index}`);
    const chats = ids.filter((id) => id !== "c3").map((id) => chat(id));
    expect(recentShown(had(...ids), chats, "c0").map(({ id }) => id)).toEqual(["c1", "c2", "c4", "c5", "c6", "c7", "c8", "c9"]);
    expect(recentShown(had("c1"), chats, "c1")).toEqual([]);
  });
});

describe("the mark of an agent", () => {
  const run = (extra: Partial<ChatRun> = {}): ChatRun => ({ target: { chatId: "c1" }, status: "waiting_approval", waiting: null, startedBy: { userId: CASEY, name: "Casey Reed" }, ...extra });
  const waits = chat("c1", { id: "r1", status: "waiting_approval" });

  it("moves while the agent works, and while it waits for the person reading", () => {
    expect(agentMark(chat("c1", { id: "r1", status: "running" }), [], BLAKE)).toEqual({ moves: true, label: "An agent is working" });
    expect(agentMark(waits, [run({ waiting: { kind: "approval", label: "Send the email" } })], BLAKE)).toEqual({ moves: true, label: "An agent is waiting for you" });
  });

  it("stands still while it waits for somebody else, for its turn, and while nobody knows for whom", () => {
    expect(agentMark(waits, [run()], BLAKE)).toEqual({ moves: false, label: "An agent is waiting for Casey" });
    expect(agentMark(chat("c1", { id: "r1", status: "queued" }), [], BLAKE)).toEqual({ moves: false, label: "Queued" });
    expect(agentMark(waits, null, BLAKE)).toEqual({ moves: false, label: "An agent is waiting" });
  });

  it("isn't there without one", () => {
    expect(agentMark(chat("c1"), [], BLAKE)).toBeNull();
  });
});
