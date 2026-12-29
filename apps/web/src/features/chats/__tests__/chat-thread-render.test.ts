import { createElement } from "react";
import { describe, expect, it, vi } from "vitest";
import { emptyTree, loadTree } from "@/lib/tree/tree-state";
import { fullTree } from "@/test/fixtures";
import type { ChatThreadProps } from "../chat-thread";
import type { ChatPaging } from "../use-open-chat";
import { ALEX, markup, message, SAM, scene, working, type Scene } from "./open-chat-fixtures";

/*
 * A chat's messages as they render (server-side, no browser), from plain props: how far they have
 * loaded, whose they are, the lines between them, and what waits at the bottom.
 */

const tree = loadTree(emptyTree, fullTree());
vi.mock("@/lib/storage/workspace-storage", async (original) => ({
  ...(await original<typeof import("@/lib/storage/workspace-storage")>()),
  useTreeState: () => tree,
}));
vi.mock("@tanstack/react-router", async (original) => ({
  ...(await original<typeof import("@tanstack/react-router")>()),
  useNavigate: () => () => undefined,
}));

const { ChatThread } = await import("../chat-thread");
const { isOwnMessage } = await import("../chat-lines");

const paging: ChatPaging = { loading: false, hasEarlier: false, loadingEarlier: false, loadEarlier: () => undefined, failed: null };

function thread(at: Scene, change: Partial<ChatThreadProps> = {}): string {
  const nothing = () => undefined;
  return markup(
    at,
    createElement(ChatThread, {
      workspaceId: at.workspaceId,
      chatId: "chat-1",
      viewer: { id: ALEX.userId, name: ALEX.name },
      history: [],
      paging,
      notes: [],
      shared: false,
      creator: null,
      createdAt: "2026-11-20T09:00:00.000Z",
      readOnly: false,
      canActOnBranches: true,
      latest: null,
      agent: { id: "otterflo", name: "Otterflo" },
      denyingId: null,
      onDenyingChange: nothing,
      openFile: nothing,
      openPath: nothing,
      onStartAgain: nothing,
      onStartElsewhere: nothing,
      waiting: [],
      removing: new Set<string>(),
      onRemoveWaiting: nothing,
      queued: [],
      onEditQueued: nothing,
      onRemoveQueued: nothing,
      onRetryQueued: nothing,
      asks: [],
      onEditAsked: nothing,
      ...change,
    }),
  );
}

/** Where each of `words` comes in the markup, in the order given: -1 when it isn't there. */
const places = (html: string, words: string[]) => words.map((word) => html.indexOf(word));
const ascending = (numbers: number[]) => numbers.every((number, index) => number >= 0 && (index === 0 || number > numbers[index - 1]!));

const sam = { userId: SAM.userId, agent: null, name: SAM.name };

describe("a chat's history as it loads", () => {
  it("is empty for a chat that doesn't exist yet, and says when a chat's messages are on their way", () => {
    const loading = { ...paging, loading: true };
    expect(thread(scene(), { chatId: null, createdAt: null, paging: loading })).not.toContain("Loading the chat");
    expect(thread(scene(), { paging: loading })).toContain("Loading the chat");
  });

  it("offers the messages before the loaded ones, or says why it has none", () => {
    expect(thread(scene(), { paging: { ...paging, hasEarlier: true } })).toContain("Load earlier");
    expect(thread(scene(), { paging: { ...paging, failed: "The server didn't answer." } })).toContain("Couldn&#x27;t load this chat. The server didn&#x27;t answer.");
  });

  it("says what couldn't be read where it would have stood, and tries that again", () => {
    const failed = { ...paging, failed: "The server didn't answer." };
    const none = thread(scene(), { paging: failed });
    expect(none).toContain("Try again");
    // What is loaded stays, and only the newer messages are missing.
    const some = thread(scene(), { paging: failed, history: [message({ id: "m1" })] });
    expect(ascending(places(some, ["Draft the launch email", "Couldn&#x27;t check for new messages. The server didn&#x27;t answer.", "Try again"]))).toBe(true);
    expect(some).not.toContain("load this chat");
  });

  it("starts a shared chat's history with who made it, once all of it has loaded", () => {
    const shared = { shared: true, creator: SAM, history: [message({ id: "m1", author: sam })] };
    expect(thread(scene(), shared)).toContain("Sam");
    expect(thread(scene(), shared)).toContain("started this chat");
    expect(thread(scene(), { ...shared, paging: { ...paging, hasEarlier: true } })).not.toContain("started this chat");
    expect(thread(scene(), { ...shared, shared: false })).not.toContain("started this chat");
  });
});

describe("the messages", () => {
  it("come in order, each run after the message that started it, with the lines saved in between", () => {
    const at = scene();
    working(at, "run-1");
    const html = thread(at, {
      history: [
        message({ id: "m1", content: "Draft the launch email", runId: "run-1" }),
        message({ id: "m2", role: "assistant", content: "From an older server", author: { userId: null, agent: { id: "codex", name: "Codex" }, name: "Codex" }, createdAt: "2026-11-22T10:00:00.000Z" }),
        message({ id: "m3", content: "Thanks", createdAt: "2026-11-22T11:00:00.000Z" }),
      ],
      latest: "run-1",
    });
    expect(ascending(places(html, ["Draft the launch email", "waiting for Otterflo to start", ">Codex<", "From an older server", "Thanks"]))).toBe(true);
  });

  it("are bubbles in a chat of one's own, with the files they carried", () => {
    const html = thread(scene(), { history: [message({ id: "m1", attachments: [{ nodeId: "plan" }, { nodeId: "gone" }] })] });
    expect(html).toContain('data-slot="user-message"');
    expect(html).toContain(">plan.md<");
    expect(html).toContain("Deleted file");
    expect(html).not.toContain("Alex Morgan");
  });

  it("say who sent them in a shared chat, but for one's own, which are bubbles there too", () => {
    const html = thread(scene(), { shared: true, history: [message({ id: "m1", content: "From Sam", author: sam }), message({ id: "m2", content: "From Alex" })] });
    expect(html).toContain("Sam Taylor");
    expect(html).not.toContain("Alex Morgan");
    expect(html.match(/data-slot="user-message"/g)).toHaveLength(1);
    expect(html).toMatch(/data-slot="user-message"[^>]*>From Alex</);
  });

  it("stay someone else's when the chat isn't shared with them any more", () => {
    const html = thread(scene(), { history: [message({ id: "m1", author: sam }), message({ id: "m2", author: { userId: null, agent: null, name: "" } })] });
    expect(html).toContain("Sam Taylor");
    expect(html).toContain("Someone");
    expect(html).not.toContain('data-slot="user-message"');
  });

  it("say what they were about, once: its file isn't drawn again under the words", () => {
    const about = { kind: "node" as const, id: "plan", name: "plan.md", nodeId: "plan", parts: [{ kind: "line", label: "The last line" }] };
    const html = thread(scene(), { history: [message({ id: "m1", about, attachments: [{ nodeId: "plan" }] })] });
    expect(html).toContain("plan.md · The last line");
    expect(html.match(/plan\.md/g)).toHaveLength(1);
    expect(html).not.toContain('data-slot="thing-card"');
  });

  it("leave no trace of a thing the reader can't open", () => {
    const plain = message({ id: "m1", author: sam });
    for (const shared of [true, false]) {
      const about = thread(scene(), { shared, history: [{ ...plain, about: { hidden: true } }] });
      expect(about).toBe(thread(scene(), { shared, history: [{ ...plain, about: null }] }));
      expect(about).toBe(thread(scene(), { shared, history: [plain] }));
    }
  });

  it("have the name of their day over the first of each, and none while all are from today", () => {
    const at = (days: number) => new Date(Date.now() - days * 86_400_000).toISOString();
    const lines = (html: string) => html.match(/data-slot="day-line"/g)?.length ?? 0;
    expect(lines(thread(scene(), { history: [message({ id: "m1", createdAt: at(0) }), message({ id: "m2", createdAt: at(0) })] }))).toBe(0);
    const html = thread(scene(), { history: [message({ id: "m1", createdAt: at(3) }), message({ id: "m2", createdAt: at(3) }), message({ id: "m3", createdAt: at(0) })] });
    expect(lines(html)).toBe(2);
    expect(html).toContain(">Today<");
    // The line that says who started the chat names its first day too.
    const shared = thread(scene(), { shared: true, creator: SAM, createdAt: at(3), history: [message({ id: "m1", createdAt: at(3) })] });
    expect(lines(shared)).toBe(1);
  });

  it("keep an answer the person can't see hidden, and a routine's message its own", () => {
    const routine = { userId: ALEX.userId, agent: { id: "routine", name: "Weekly summary" }, name: ALEX.name };
    const html = thread(scene(), {
      history: [
        message({ id: "m1", content: "Summarize the week", author: routine }),
        message({ id: "m2", role: "assistant", content: "", hidden: true, sources: ["Customer data"], author: { userId: null, agent: { id: "otterflo", name: "Otterflo" }, name: "Otterflo" } }),
      ],
    });
    expect(html).toContain("Weekly summary");
    expect(html).toContain("Answer hidden");
    expect(html).toContain("Customer data");
    // It was posted for Alex, who didn't write it: no bubble of theirs, and nothing they jump to.
    expect(html).not.toContain("Your message");
    expect(isOwnMessage({ author: routine }, ALEX.userId)).toBe(false);
    expect(isOwnMessage({ author: ALEX }, ALEX.userId)).toBe(true);
  });
});

describe("a message for the people in the chat that nobody answered", () => {
  const history = [message({ id: "m1", content: "Could they move up too?" })];

  it("can go to the agent after all, by the name of the one the chat has", () => {
    expect(thread(scene(), { history, shared: true })).toContain(">Ask Otterflo<");
    expect(thread(scene(), { history, shared: true, agent: { id: "codex", name: "Codex" } })).toContain(">Ask Codex<");
  });

  it("offers nothing where an agent answers anyway, and to nobody who only reads", () => {
    // In a chat of one's own it always does.
    expect(thread(scene(), { history })).not.toContain(">Ask ");
    expect(thread(scene(), { history, shared: true, readOnly: true })).not.toContain(">Ask ");
    expect(thread(scene(), { history, shared: true, agent: null })).not.toContain(">Ask ");
    expect(thread(scene(), { history: [{ ...history[0]!, author: sam }], shared: true })).not.toContain(">Ask ");
    // One for the agent is on its way.
    const sent = message({ id: "m9", runId: "run-1", content: "Use the Q4 numbers", delivery: { mode: "steer", state: "queued" } });
    expect(thread(scene(), { history, shared: true, waiting: [sent] })).not.toContain(">Ask ");
  });
});

describe("what waits at the bottom", () => {
  const sent = message({ id: "m9", runId: "run-1", content: "Use the Q4 numbers", delivery: { mode: "steer", state: "queued" } });

  it("is a message the agent doesn't have yet, which its sender may take back", () => {
    const html = thread(scene(), { waiting: [sent] });
    expect(html).toContain("Use the Q4 numbers");
    expect(html).toContain("Sent while working");
    expect(html).toContain("Take back");
    expect(thread(scene(), { waiting: [{ ...sent, author: sam }] })).not.toContain("Take back");
    expect(thread(scene(), { waiting: [sent], readOnly: true })).not.toContain("Take back");
  });

  it("is a message queued behind a run, which says for whom it waits or why it failed", () => {
    const held = { chatId: "chat-1", input: { content: "And the Q4 numbers", agent: { id: "otterflo" } } };
    const queued = [held];
    expect(thread(scene(), { queued })).toContain("Sends when Otterflo finishes");
    expect(thread(scene(), { queued, agent: null })).toContain("Sends when the agent finishes");
    const failed = thread(scene(), { queued: [{ ...held, error: "The server didn't answer." }] });
    expect(failed).toContain("Couldn&#x27;t send: The server didn&#x27;t answer.");
    expect(failed).toContain("Try again");
    // It is their own bubble in every chat, and goes back to the box with Edit.
    for (const shared of [true, false]) {
      const html = thread(scene(), { queued, shared });
      expect(html).toContain(">Edit<");
      expect(html).toContain(">Take back<");
      expect(html).toContain('data-slot="user-message"');
    }
  });

  it("is every message queued so, in the order they go, each to edit or take back", () => {
    const at = scene();
    working(at, "run-1");
    const say = (content: string, files: string[] = []) => ({ chatId: "chat-1", input: { content, attachments: files.map((nodeId) => ({ nodeId })), agent: { id: "codex" } } });
    // Codex gets them; it is Otterflo who works now.
    const html = thread(at, { latest: "run-1", agent: { id: "codex", name: "Codex" }, queued: [say("Shorten the headline"), say("Fix the numbers", ["n1", "n2"]), say("Tell Sam")] });
    expect(ascending(places(html, ["Shorten the headline", "Sends when Otterflo finishes", "Fix the numbers", "Sends after that one", "2 files", "Tell Sam"]))).toBe(true);
    expect(html.match(/>Edit</g)).toHaveLength(3);
    expect(html.match(/>Take back</g)).toHaveLength(3);
  });

  it("is a message that waits for an OK to go over a budget, but not for someone who only reads", () => {
    const asks = [{ requestId: "req-1", content: "Rebuild the pricing page", state: "waiting" as const, reason: null }];
    expect(thread(scene(), { asks })).toContain("Sends once an owner or admin allows it");
    expect(thread(scene(), { asks, readOnly: true })).not.toContain("Rebuild the pricing page");
  });
});
