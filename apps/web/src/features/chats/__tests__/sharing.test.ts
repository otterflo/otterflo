import { QueryClient } from "@tanstack/react-query";
import { afterEach, describe, expect, it, vi } from "vitest";
import { api } from "@/lib/api";
import { queryKeys } from "@/lib/api/queries";
import type { Chat, Message } from "@/lib/api/types";
import { ApiError } from "@/lib/http/errors";
import {
  applyRenamedChat,
  chatCreatorFromError,
  chatHistory,
  chatKeys,
  chatsApi,
  chatTitleInput,
  earlierPage,
  MESSAGE_PAGE,
  messagePagesQuery,
  updateNewestMessages,
} from "../api";
import { approvalOutcome, canAllow } from "../approval-text";
import { applyRunEvents, canStopRun, emptyRunState, pendingApprovalFor, runEndParts, type RunState } from "../run-state";
import { parseApprovals, parseRunEvent, type RunEvent } from "../run-types";

/*
 * Chat sharing as the API sends it (contracts/chat-sharing.md): hidden parts kept and never shown,
 * the deny reason after a reload, who may stop a run, renaming, the share endpoints and paging.
 */

const alex = { userId: "u-alex", name: "Alex Morgan" };
const robin = { userId: "u-robin", name: "Robin Stone" };

/** Raw events as the stream sends them, numbered from 1, through the real parser. */
function events(...items: Array<[string, Record<string, unknown>]>): RunEvent[] {
  return items.map(([type, data], index) => {
    const event = parseRunEvent(type, { seq: index + 1, ...data });
    if (!event) throw new Error(`The parser dropped ${type}`);
    return event;
  });
}

const replay = (...items: Array<[string, Record<string, unknown>]>): RunState => applyRunEvents(emptyRunState("run-1"), events(...items));

const run = {
  id: "run-1",
  workspaceId: "ws",
  kind: "chat",
  chatId: "chat-1",
  taskId: null,
  agent: { id: "otterflo", name: "Otterflo", harness: "otterflo" },
  model: { provider: "anthropic", id: "claude-sonnet-5-5" },
  startedBy: alex,
  status: "running",
  mode: "ask_before_changes",
  budget: { maxCostCents: 500, maxMinutes: 30 },
  usage: { inputTokens: 0, outputTokens: 0, costCents: 0 },
  sandbox: null,
  summary: null,
  error: null,
  changedFiles: [],
  conflicts: [],
  contentHidden: false,
  createdAt: "2026-11-23T09:00:00.000Z",
  startedAt: "2026-11-23T09:00:01.000Z",
  finishedAt: null,
};

/** An approval card hidden from the reader: no tool, title, details or input. */
const hiddenCard = {
  id: "approval-7",
  runId: "run-1",
  requestedFor: alex,
  createdAt: "2026-11-23T09:01:00.000Z",
  status: "pending",
  expiresAt: null,
  run: { kind: "chat", chatId: "chat-1", taskId: null, agent: { id: "otterflo", name: "Otterflo" } },
  hidden: true,
  sources: ["Customer data"],
};

afterEach(() => vi.restoreAllMocks());

describe("hidden parts of a shared chat", () => {
  it("keeps a hidden approval card, live and from the list, and never offers Allow on it", () => {
    const state = replay(["run.started", { run }], ["approval.requested", { approval: hiddenCard }]);
    const card = state.approvals["approval-7"]!;
    expect(card).toMatchObject({ hidden: true, sources: ["Customer data"], tool: "", title: "", input: {}, status: "pending" });
    expect(state.status).toBe("waiting_approval");
    expect(state.blocks.map((block) => block.kind)).toEqual(["approval"]);
    expect(canAllow(card)).toBe(false);
    // The person it waits for still finds it, to deny it (lead-calls.test.ts).
    expect(pendingApprovalFor(state, alex.userId)?.hidden).toBe(true);

    expect(parseApprovals([hiddenCard]).map((approval) => [approval.id, approval.hidden])).toEqual([["approval-7", true]]);
    // A card with neither a tool nor the hidden mark is still not an approval.
    expect(parseApprovals([{ ...hiddenCard, hidden: undefined }])).toEqual([]);
  });

  it("shows no stale content once a run's parts turn hidden, replayed with ?since= or live", () => {
    const state = replay(
      ["run.started", { run }],
      ["message.delta", { text: "Reading the rows from " }],
      ["step.started", { stepId: "s1", hidden: true, source: "Customer data" }],
      ["step.finished", { stepId: "s1", status: "ok", hidden: true, source: "Customer data" }],
      ["message.delta", { hidden: true, sources: ["Customer data"] }],
      ["message.completed", { messageId: "m-2", hidden: true, sources: ["Customer data"] }],
      ["run.finished", { status: "finished", summary: null, usage: null, changedFiles: [], conflicts: [], hidden: true, sources: ["Customer data"] }],
    );
    const text = state.blocks.filter((block) => block.kind === "text");
    // The words that came before the hidden step belong to the hidden message: gone.
    expect(text).toHaveLength(1);
    expect(text[0]).toMatchObject({ text: "", hidden: ["Customer data"], completed: true });
    expect(JSON.stringify(state)).not.toContain("Reading the rows");
    expect(state.blocks.flatMap((block) => (block.kind === "steps" ? block.steps : []))).toEqual([
      expect.objectContaining({ stepId: "s1", hidden: "Customer data", title: "", status: "ok" }),
    ]);
    expect(runEndParts(state)).toMatchObject({ summary: null, hidden: ["Customer data"], error: null });
  });

  it("drops a summary and an error it knew when a failed run's end arrives hidden", () => {
    const known = replay(["run.started", { run: { ...run, summary: "Found 3 accounts in prod database" } }]);
    const state = applyRunEvents(
      { ...known, summary: "Found 3 accounts in prod database" },
      events(
        ["run.started", { run }],
        ["run.failed", { error: null, summary: null, usage: null, changedFiles: [], conflicts: [], hidden: true, sources: ["prod database"] }],
      ).map((event) => ({ ...event, seq: event.seq + 10 })),
    );
    expect(state).toMatchObject({ status: "failed", summary: null, error: null, endHidden: ["prod database"] });
    // It still failed, without saying why to this reader.
    expect(runEndParts(state)).toMatchObject({ error: "The run failed.", summary: null, hidden: ["prod database"] });
  });

  it("shows the deny reason again after a reload, from approval.resolved", () => {
    const card = {
      id: "approval-8",
      runId: "run-1",
      tool: "write_file",
      title: "Save plan.md",
      details: "Otterflo wants to save /General/plan.md.",
      input: { path: "/General/plan.md", content: "Plan" },
      requestedFor: alex,
      createdAt: "2026-11-23T09:01:00.000Z",
      status: "pending",
      expiresAt: null,
    };
    // A reload reads the events from the start: the card, then the person's answer with its reason.
    const state = replay(
      ["run.started", { run }],
      ["approval.requested", { approval: card }],
      ["approval.resolved", { approvalId: "approval-8", status: "denied", decision: "deny", by: alex, message: "Not before the review" }],
    );
    const answered = state.approvals["approval-8"]!;
    expect(answered).toMatchObject({ status: "denied", decision: "deny", message: "Not before the review" });
    expect(approvalOutcome(answered, state.decidedBy["approval-8"], alex.userId)).toBe("You denied it: Not before the review");
  });
});

describe("who may stop a run in a shared chat", () => {
  const alexsRun = { run: { ...run } } as unknown as Pick<RunState, "run">;
  it("lets the run's person, the chat's creator, owners and admins stop it; not other members", () => {
    expect(canStopRun(alexsRun, { viewerId: alex.userId, chatAccess: "reply", role: "member" })).toBe(true);
    expect(canStopRun(alexsRun, { viewerId: robin.userId, chatAccess: "owner", role: "member" })).toBe(true);
    expect(canStopRun(alexsRun, { viewerId: robin.userId, chatAccess: "view", role: "admin" })).toBe(true);
    expect(canStopRun(alexsRun, { viewerId: robin.userId, chatAccess: "reply", role: "member" })).toBe(false);
    expect(canStopRun(alexsRun, { viewerId: robin.userId, chatAccess: "view", role: "member" })).toBe(false);
  });
});

describe("a chat that isn't shared with the reader", () => {
  it("names whom to ask from the 403", () => {
    const body = {
      error: {
        code: "forbidden",
        message: "Alex Morgan hasn't shared this chat with you. Ask them to share it.",
        details: { creator: { userId: alex.userId, name: alex.name } },
      },
    };
    expect(chatCreatorFromError(new ApiError("api", 403, "forbidden", body.error.message, body))).toEqual(alex);
    expect(chatCreatorFromError(new ApiError("api", 404, "not_found", "Not found"))).toBeNull();
  });
});

describe("sharing and renaming requests", () => {
  it("sends members, share checks, removals, renames and approval filters as the contract says", async () => {
    const request = vi.spyOn(api, "request").mockResolvedValue(undefined as never);
    await chatsApi.putChatMembers("chat-1", [{ userId: robin.userId, access: "view" }]);
    await chatsApi.shareCheck("chat-1", [robin.userId]);
    await chatsApi.removeChatMember("chat-1", robin.userId);
    await chatsApi.renameChat("chat-1", "Churn, Q4");
    await chatsApi.renameChat("chat-1", null);
    await chatsApi.listApprovals("ws-1", ["allowed", "denied", "expired"], { since: "2026-11-23T08:00:00.000Z", limit: 50 });
    expect(request.mock.calls).toEqual([
      ["PUT", "/v1/chats/chat-1/members", { people: [{ userId: robin.userId, access: "view" }] }],
      ["POST", "/v1/chats/chat-1/share-check", { userIds: [robin.userId] }],
      ["DELETE", `/v1/chats/chat-1/members/${robin.userId}`],
      ["PATCH", "/v1/chats/chat-1", { title: "Churn, Q4" }],
      ["PATCH", "/v1/chats/chat-1", { title: null }],
      ["GET", "/v1/workspaces/ws-1/approvals?status=allowed%2Cdenied%2Cexpired&since=2026-11-23T08%3A00%3A00.000Z&limit=50"],
    ]);
  });

  it("renames a chat where it is, without moving it in the list", () => {
    const queryClient = new QueryClient();
    const chat = (id: string, title: string): Chat => ({
      id,
      workspaceId: "ws-1",
      title,
      createdBy: alex.userId,
      createdAt: "2026-11-20T09:00:00.000Z",
      updatedAt: "2026-11-20T09:00:00.000Z",
      access: "owner",
      memberCount: 1,
    });
    queryClient.setQueryData(queryKeys.chats("ws-1"), [chat("a", "Pricing"), chat("b", "Churn"), chat("c", "Launch")]);
    queryClient.setQueryData(queryKeys.chat("b"), chat("b", "Churn"));
    applyRenamedChat(queryClient, "ws-1", { ...chat("b", "Accounts likely to churn"), updatedAt: "2026-11-20T09:00:00.000Z" });
    expect(queryClient.getQueryData<Chat[]>(queryKeys.chats("ws-1"))?.map((item) => item.title)).toEqual([
      "Pricing",
      "Accounts likely to churn",
      "Launch",
    ]);
    expect(queryClient.getQueryData<Chat>(queryKeys.chat("b"))?.title).toBe("Accounts likely to churn");
    expect(chatTitleInput("  Churn   report  ")).toBe("Churn report");
    expect(chatTitleInput("   ")).toBeNull();
    expect(chatTitleInput("x".repeat(250))).toHaveLength(200);
  });
});

describe("paging a chat's messages", () => {
  const message = (index: number): Message => ({
    id: `m${String(index).padStart(3, "0")}`,
    chatId: "chat-1",
    role: index % 2 ? "assistant" : "user",
    content: `Message ${index}`,
    attachments: [],
    author: { userId: alex.userId, agent: null, name: alex.name },
    runId: null,
    createdAt: new Date(Date.UTC(2026, 10, 23, 9, 0, index)).toISOString(),
  });

  /** A server holding `count` messages: pages of the newest 200, oldest first, before an id. */
  function server(count: () => number) {
    return vi.spyOn(chatsApi, "listMessages").mockImplementation(async (_chatId, page = {}) => {
      const all = Array.from({ length: count() }, (_, index) => message(index + 1));
      const end = page.before ? all.findIndex((item) => item.id === page.before) : all.length;
      return all.slice(Math.max(0, end - MESSAGE_PAGE), end);
    });
  }

  it("asks for the newest page, then the one before its oldest message, until a short page", () => {
    expect(earlierPage(Array.from({ length: MESSAGE_PAGE }, (_, index) => message(index + 1)))).toBe("m001");
    expect(earlierPage([message(1), message(2)])).toBeUndefined();
  });

  it("loads earlier pages and keeps every message once, oldest first, as new ones arrive", async () => {
    let total = 450;
    const listMessages = server(() => total);
    const queryClient = new QueryClient();
    const options = messagePagesQuery("chat-1");
    await queryClient.fetchInfiniteQuery({ ...options, pages: 3 });
    let history = chatHistory(queryClient.getQueryData(options.queryKey));
    expect(history).toHaveLength(450);
    expect(history[0]?.id).toBe("m001");
    expect(listMessages.mock.calls.map(([, page]) => page?.before ?? null)).toEqual([null, "m251", "m051"]);

    // Three more messages: the newest page moves on, and a refresh reads the pages again from it.
    total = 453;
    await queryClient.refetchQueries({ queryKey: queryKeys.messages("chat-1") });
    history = chatHistory(queryClient.getQueryData(options.queryKey));
    expect(history.map((item) => item.id)).toEqual(Array.from({ length: 453 }, (_, index) => message(index + 1).id));

    // A message sent here lands on the newest page, at the end.
    updateNewestMessages(queryClient, "chat-1", (messages) => [...(messages ?? []), message(454)]);
    expect(chatHistory(queryClient.getQueryData(chatKeys.messagePages("chat-1"))).at(-1)?.id).toBe("m454");
  });
});
