import { QueryClient } from "@tanstack/react-query";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Chat, Message, PostMessageInput } from "@/lib/api/types";
import { ApiError } from "@/lib/http/errors";
import { setStoragePerson } from "@/lib/person-storage";
import { emptyRunState, type RunState } from "../run-state";
import type { Run } from "../run-types";
import { flushQueued, messageQueue, retryDelay, type SendApi, type SendContext, type SendInput } from "../send";

const busy = () => new ApiError("api", 409, "conflict", "The agent is still working on the last message.");

const input = (content: string, nodeIds: string[] = []): SendInput => ({
  content,
  attachments: nodeIds.map((nodeId) => ({ nodeId })),
  agent: { id: "otterflo" },
});

function message(chatId: string, runId: string | null): Message {
  return {
    id: `m-${Math.random()}`,
    chatId,
    role: "user",
    content: "x",
    attachments: [],
    author: { userId: "u_alex", agent: null, name: "Alex Morgan" },
    runId,
    createdAt: "2026-11-22T09:00:00.000Z",
  };
}

let workspace = 0;

function setup(options: { activeRun?: string | null; post?: SendApi["postMessage"] } = {}) {
  const workspaceId = `ws-${++workspace}`;
  const runs = new Map<string, RunState>();
  const store = {
    seed: vi.fn(),
    follow: vi.fn(),
    getRun: vi.fn((runId: string) => runs.get(runId) ?? emptyRunState(runId)),
  };
  const chat: Chat = {
    id: "chat-1",
    workspaceId,
    title: "Launch plan",
    createdBy: "u_alex",
    createdAt: "2026-11-22T09:00:00.000Z",
    updatedAt: "2026-11-22T09:00:00.000Z",
    activeRun: options.activeRun ? { id: options.activeRun, status: "running" } : null,
  };
  const api = {
    createChat: vi.fn(async () => chat),
    postMessage: vi.fn(options.post ?? (async (chatId: string, _input: PostMessageInput) => message(chatId, "run-new"))),
    listChats: vi.fn(async () => [chat]),
    listMessages: vi.fn(async () => [] as Message[]),
    getRun: vi.fn(async (runId: string) => ({ id: runId, status: "finished" }) as Run),
  } satisfies SendApi;
  const context: SendContext = {
    workspaceId,
    queryClient: new QueryClient(),
    store,
    me: { userId: "u_alex", name: "Alex Morgan" },
    agentName: "Otterflo",
    api,
  };
  return { workspaceId, context, api, store, runs, chat, queue: messageQueue(workspaceId) };
}

describe("the messages that wait", () => {
  afterEach(() => setStoragePerson(null));

  it("are the person's who wrote them: someone else who signs in on the same page has none", () => {
    setStoragePerson("u_alex");
    messageQueue("ws-shared").add({ chatId: "chat-1", input: input("Then summarize it.") });
    setStoragePerson("u_sam");
    expect(messageQueue("ws-shared").get("chat-1")).toBeUndefined();
    setStoragePerson("u_alex");
    expect(messageQueue("ws-shared").get("chat-1")?.input.content).toBe("Then summarize it.");
  });
});

describe("sending a queued message", () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it("after a 409 waits for the run that is going, instead of retrying in a loop", async () => {
    const { context, api, store, queue } = setup({ activeRun: "run-9" });
    api.postMessage.mockRejectedValueOnce(busy());
    queue.add({ chatId: "chat-1", input: input("Then summarize it.") });

    await flushQueued(context, "chat-1");
    expect(api.postMessage).toHaveBeenCalledTimes(1);
    expect(queue.get("chat-1")).toMatchObject({ attempts: 1, waitFor: "run-9", input: { content: "Then summarize it." } });
    // Following run-9 is what sends it again: its end calls flushQueued.
    expect(store.follow).toHaveBeenCalledWith("run-9");

    await vi.advanceTimersByTimeAsync(120_000);
    expect(api.postMessage).toHaveBeenCalledTimes(1);

    // run-9 ends: the runs store's `ended` sends the message.
    await flushQueued(context, "chat-1");
    expect(api.postMessage).toHaveBeenCalledTimes(2);
    expect(queue.get("chat-1")).toBeUndefined();
  });

  it("backs off when the API can't say which run is going", async () => {
    const { context, api, queue } = setup({ activeRun: null });
    api.listChats.mockRejectedValue(new Error("offline"));
    api.postMessage.mockRejectedValueOnce(busy()).mockRejectedValueOnce(busy());
    queue.add({ chatId: "chat-1", input: input("Then summarize it.") });

    await flushQueued(context, "chat-1");
    expect(queue.get("chat-1")).toMatchObject({ attempts: 1, waitFor: null });
    await vi.advanceTimersByTimeAsync(retryDelay(1) - 1);
    expect(api.postMessage).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(1);
    expect(api.postMessage).toHaveBeenCalledTimes(2);
    // The second 409 waits twice as long.
    await vi.advanceTimersByTimeAsync(retryDelay(2) - 1);
    expect(api.postMessage).toHaveBeenCalledTimes(2);
    await vi.advanceTimersByTimeAsync(1);
    expect(api.postMessage).toHaveBeenCalledTimes(3);
    expect(queue.get("chat-1")).toBeUndefined();
  });

  it("never drops the message it took when another is queued while it was being sent", async () => {
    let refuse!: (error: unknown) => void;
    const { context, queue } = setup({
      activeRun: "run-9",
      post: () =>
        new Promise<Message>((_, reject) => {
          refuse = reject;
        }),
    });
    queue.add({ chatId: "chat-1", input: input("Then summarize it.", ["plan"]) });

    const sending = flushQueued(context, "chat-1");
    expect(queue.get("chat-1")).toBeUndefined();
    // The person sends another message while the first is on its way.
    queue.add({ chatId: "chat-1", input: input("And mail it to Sam.", ["plan", "brief"]) });
    refuse(busy());
    await sending;

    expect(queue.get("chat-1")?.input).toEqual({
      content: "Then summarize it.\n\nAnd mail it to Sam.",
      attachments: [{ nodeId: "plan" }, { nodeId: "brief" }],
      agent: { id: "otterflo" },
    });
  });

  it("keeps the message with the reason when sending fails for another reason", async () => {
    const { context, api, queue } = setup();
    api.postMessage.mockRejectedValueOnce(new ApiError("api", 0, "network_error", "Can't reach Otterflo."));
    queue.add({ chatId: "chat-1", input: input("Then summarize it.") });
    await flushQueued(context, "chat-1");
    expect(queue.get("chat-1")).toMatchObject({ error: "Can't reach Otterflo.", input: { content: "Then summarize it." } });
  });

  it("finds the running run from the chat's messages when the list doesn't say", async () => {
    const { context, api, store, queue } = setup();
    api.postMessage.mockRejectedValueOnce(busy());
    api.listChats.mockResolvedValue([]);
    api.listMessages.mockResolvedValue([message("chat-1", "run-1"), message("chat-1", "run-2")]);
    api.getRun.mockResolvedValue({ id: "run-2", status: "waiting_approval" } as Run);
    queue.add({ chatId: "chat-1", input: input("Then summarize it.") });
    await flushQueued(context, "chat-1");
    expect(api.getRun).toHaveBeenCalledWith("run-2");
    expect(store.follow).toHaveBeenCalledWith("run-2");
    expect(queue.get("chat-1")?.waitFor).toBe("run-2");
  });
});
