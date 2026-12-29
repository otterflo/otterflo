import { describe, expect, it } from "vitest";
import { queryKeys } from "@/lib/api/queries";
import { ApiError } from "@/lib/http/errors";
import { chatKeys } from "../api";
import { messageQueue } from "../send";
import { useOpenChat } from "../use-open-chat";
import { chat, hookValue, loaded, message, SAM, scene, working } from "./open-chat-fixtures";

/*
 * A chat, for whatever shows it (./use-open-chat.ts): one that doesn't exist yet, one with its
 * messages and a run, one shared with the person, and one they can't open.
 */

describe("a chat that doesn't exist yet", () => {
  it("answers at once, with no messages and no run, and is the person's", () => {
    const at = scene();
    const open = hookValue(at, () => useOpenChat(at.workspaceId, null));
    expect(open).toMatchObject({
      chatId: null,
      chat: undefined,
      refusal: null,
      owns: true,
      readOnly: false,
      history: [],
      paging: { loading: false, hasEarlier: false, loadingEarlier: false, failed: null },
      latest: null,
      running: false,
      stopDisabledReason: null,
      stopBlockedBy: null,
      waiting: [],
      queued: undefined,
      queue: [],
    });
    expect(open.sharing).toMatchObject({ shared: false, sharedBy: null, creator: null, rename: null });
    // Every question about a chat is off: nothing is asked for a chat with no id.
    const asked = at.client.getQueryCache().getAll().filter((query) => query.queryKey[0] === "chats");
    expect(asked.map((query) => query.state.fetchStatus)).toEqual(asked.map(() => "idle"));
  });
});

describe("a chat on screen", () => {
  it("has its messages oldest first, and follows its newest run", () => {
    const at = scene();
    loaded(at, chat(at), [message({ id: "m1", runId: "run-1" }), message({ id: "m2", runId: "run-2" })]);
    working(at, "run-2");
    const open = hookValue(at, () => useOpenChat(at.workspaceId, "chat-1"));
    expect(open.history.map(({ id }) => id)).toEqual(["m1", "m2"]);
    expect(open.latest).toBe("run-2");
    expect(open.running).toBe(true);
    expect(open.owns).toBe(true);
    // Their own run: they may stop it.
    expect(open.stopDisabledReason).toBeNull();
  });

  it("follows the run the chat names until its messages load", () => {
    const at = scene();
    at.client.setQueryData(queryKeys.chat("chat-1"), chat(at, { activeRun: { id: "run-7", status: "running" } }));
    expect(hookValue(at, () => useOpenChat(at.workspaceId, "chat-1")).latest).toBe("run-7");
  });

  it("keeps apart the messages that wait for the agent", () => {
    const at = scene();
    const sent = message({ id: "m2", runId: "run-1", content: "Use the Q4 numbers", delivery: { mode: "steer", state: "queued" } });
    loaded(at, chat(at), [message({ id: "m1", runId: "run-1" }), sent]);
    working(at, "run-1");
    const open = hookValue(at, () => useOpenChat(at.workspaceId, "chat-1"));
    expect(open.waiting.map(({ id }) => id)).toEqual(["m2"]);
    expect(open.removing.size).toBe(0);
  });

  it("has the message that waits here for a run to end, and lets go of it", () => {
    const at = scene();
    loaded(at, chat(at), []);
    messageQueue(at.workspaceId).add({ chatId: "chat-1", input: { content: "And the Q4 numbers", agent: { id: "otterflo" } } });
    const open = hookValue(at, () => useOpenChat(at.workspaceId, "chat-1"));
    expect(open.queued?.input.content).toBe("And the Q4 numbers");
    open.removeQueued();
    expect(messageQueue(at.workspaceId).get("chat-1")).toBeUndefined();
  });

  it("has every message that waits here, and lets go of the one it is given", () => {
    const at = scene();
    loaded(at, chat(at), []);
    const queue = messageQueue(at.workspaceId);
    const add = (content: string, id?: string) => queue.add({ chatId: "chat-1", input: { content, agent: { id: "otterflo" }, ...(id ? { about: { kind: "node", id } } : {}) } });
    add("Make the headline shorter", "design-1");
    add("And tell Sam");
    const open = hookValue(at, () => useOpenChat(at.workspaceId, "chat-1"));
    expect(open.queue.map(({ input }) => input.content)).toEqual(["Make the headline shorter", "And tell Sam"]);
    open.removeQueued(open.queue[1]);
    expect(queue.list("chat-1").map(({ input }) => input.content)).toEqual(["Make the headline shorter"]);
    queue.remove("chat-1");
  });
});

describe("a chat someone else made", () => {
  const shared = (access: "reply" | "view") => {
    const at = scene();
    loaded(at, chat(at, { access, createdBy: SAM.userId, memberCount: 1 }), [message({ id: "m1", runId: "run-1", author: { userId: SAM.userId, agent: null, name: SAM.name } })]);
    at.client.setQueryData(chatKeys.chatMembers("chat-1"), { creator: { ...SAM, image: null }, members: [] });
    working(at, "run-1", SAM);
    return hookValue(at, () => useOpenChat(at.workspaceId, "chat-1"));
  };

  it("says who may stop its run instead of them", () => {
    const open = shared("reply");
    expect(open.owns).toBe(false);
    expect(open.readOnly).toBe(false);
    expect(open.stopDisabledReason).toBe("Only Sam or an admin can stop it");
    expect(open.stopBlockedBy).toEqual({ owner: "Sam", people: [{ name: "Sam", does: "runs it, made this chat" }] });
    expect(open.sharing.sharedBy).toBe("Sam Taylor");
  });

  it("is read only when it is shared to view", () => {
    expect(shared("view").readOnly).toBe(true);
  });
});

describe("a chat of another workspace the person is in", () => {
  it("shows nothing of it here, as while it loads", () => {
    const at = scene();
    loaded(at, chat(at, { workspaceId: "ws-other", access: "view" }), [message({ id: "m1", runId: "run-1" })]);
    working(at, "run-1");
    const open = hookValue(at, () => useOpenChat(at.workspaceId, "chat-1"));
    expect(open).toMatchObject({ elsewhere: "ws-other", chat: undefined, refusal: null, history: [], latest: null, running: false, readOnly: false, paging: { loading: true } });
  });

  it("is an ordinary chat in its own", () => {
    const at = scene();
    loaded(at, chat(at), []);
    expect(hookValue(at, () => useOpenChat(at.workspaceId, "chat-1")).elsewhere).toBeNull();
  });
});

describe("a chat the person can't open", () => {
  it("keeps why, and doesn't ask for its messages", () => {
    const at = scene();
    const error = new ApiError("api", 403, "forbidden", "Sam Taylor hasn't shared this chat with you.");
    const query = at.client.getQueryCache().build(at.client, { queryKey: queryKeys.chat("chat-1") });
    query.setState({ status: "error", error, errorUpdatedAt: Date.now(), errorUpdateCount: 1, fetchFailureCount: 1 });
    const open = hookValue(at, () => useOpenChat(at.workspaceId, "chat-1"));
    expect(open.refusal?.error).toBe(error);
    expect(open.paging).toMatchObject({ loading: false, failed: null });
    expect(open.history).toEqual([]);
  });
});
