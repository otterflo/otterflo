import { QueryClient } from "@tanstack/react-query";
import { afterEach, describe, expect, it, vi } from "vitest";
import { api } from "@/lib/api";
import { queryKeys } from "@/lib/api/queries";
import type { Chat } from "@/lib/api/types";
import { ApiError } from "@/lib/http/errors";
import { archivedChatsQuery, chatsApi } from "../api";
import {
  archiveChat,
  byActivity,
  chatActions,
  chatGroups,
  type ChatActionsContext,
  chatName,
  deleteChat,
  deleteChatText,
  groupChats,
  pinChat,
  unpinChat,
} from "../chat-actions";

/*
 * Pin, archive and delete (contracts/product-api.md, "Pin, archive and delete"): what a chat's
 * menu offers to whom, how the lists group pinned chats, the delete dialog's words, and the
 * actions against fake endpoints.
 */

const chat = (id: string, fields: Partial<Chat> = {}): Chat => ({
  id,
  workspaceId: "ws-1",
  title: id.toUpperCase(),
  createdBy: "u-alex",
  createdAt: "2026-12-01T10:00:00.000Z",
  updatedAt: "2026-12-01T10:00:00.000Z",
  access: "owner",
  ...fields,
});

describe("a chat's menu", () => {
  it("offers Pin or Unpin and Archive, and Delete only to whoever may delete it", () => {
    // The creator.
    expect(chatActions(chat("a", { canDelete: true }))).toEqual(["pin", "archive", "delete"]);
    expect(chatActions(chat("a", { canDelete: true, pinned: true }))).toEqual(["unpin", "archive", "delete"]);
    // Members it is shared with pin and archive in their own lists, and can't delete it.
    expect(chatActions(chat("a", { access: "reply", canDelete: false }))).toEqual(["pin", "archive"]);
    expect(chatActions(chat("a", { access: "view", canDelete: false, pinned: true }))).toEqual(["unpin", "archive"]);
    // An owner or admin it is shared with may delete it.
    expect(chatActions(chat("a", { access: "view", canDelete: true }))).toEqual(["pin", "archive", "delete"]);
  });

  it("offers Unarchive for an archived chat, with Delete for whoever may", () => {
    expect(chatActions(chat("a", { archived: true, canDelete: true }))).toEqual(["unarchive", "delete"]);
    expect(chatActions(chat("a", { archived: true, access: "reply", canDelete: false }))).toEqual(["unarchive"]);
  });

  it("reads a server without pins as nothing pinned, archived or deletable", () => {
    expect(chatActions(chat("a"))).toEqual(["pin", "archive"]);
  });

  it("names a chat without a title New chat", () => {
    expect(chatName(chat("a", { title: null }))).toBe("New chat");
    expect(chatName(chat("a", { title: "  " }))).toBe("New chat");
    expect(chatName(chat("a", { title: "Q4 plan" }))).toBe("Q4 plan");
  });
});

describe("the lists", () => {
  // As the API sends them: pinned first, newest pin first, then the rest by activity.
  const listed = [
    chat("p2", { pinned: true, updatedAt: "2026-11-20T10:00:00.000Z" }),
    chat("p1", { pinned: true, access: "reply", updatedAt: "2026-12-03T10:00:00.000Z" }),
    chat("s1", { access: "view", updatedAt: "2026-12-04T09:00:00.000Z" }),
    chat("o1", { updatedAt: "2026-12-04T08:00:00.000Z" }),
    chat("o2", { updatedAt: "2026-12-02T08:00:00.000Z" }),
  ];

  it("puts pinned chats first, in the order the API sent them", () => {
    const { pinned, rest } = groupChats(listed);
    expect(pinned.map((item) => item.id)).toEqual(["p2", "p1"]);
    expect(rest.map((item) => item.id)).toEqual(["s1", "o1", "o2"]);
  });

  it("groups the Chats side panel as Pinned, Shared with you and Your chats", () => {
    expect(chatGroups(listed).map((group) => [group.label, group.chats.map((item) => item.id)])).toEqual([
      ["Pinned", ["p2", "p1"]],
      ["Shared with you", ["s1"]],
      ["Your chats", ["o1", "o2"]],
    ]);
  });

  it("leaves the person's own chats without a heading when they are all there is", () => {
    expect(chatGroups([chat("o1"), chat("o2")])).toEqual([{ id: "own", label: null, chats: [chat("o1"), chat("o2")] }]);
    expect(chatGroups([chat("p1", { pinned: true })]).map((group) => group.label)).toEqual(["Pinned"]);
    expect(chatGroups([chat("p1", { pinned: true }), chat("o1")]).map((group) => group.label)).toEqual(["Pinned", "Your chats"]);
    expect(chatGroups([])).toEqual([]);
  });

  it("sorts Recent chats by activity, pinned or not", () => {
    expect(byActivity(listed).map((item) => item.id)).toEqual(["s1", "o1", "p1", "o2", "p2"]);
  });
});

describe("the delete dialog", () => {
  it("says it's for everyone and for good", () => {
    expect(deleteChatText(chat("a", { title: "Q4 plan" }))).toEqual({
      title: "Delete Q4 plan?",
      description: "It's deleted for everyone it's shared with. This can't be undone.",
    });
    expect(deleteChatText(chat("a", { title: null })).title).toBe("Delete New chat?");
  });

  it("says the agent at work stops first", () => {
    expect(deleteChatText(chat("a", { title: "Q4 plan", activeRun: { id: "run-1", status: "running" } })).description).toBe(
      "It's deleted for everyone it's shared with. This can't be undone. The agent working in it stops first.",
    );
  });
});

describe("the actions", () => {
  function context() {
    const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const fake = {
      pinChat: vi.fn(async (chatId: string) => chat(chatId, { pinned: true })),
      unpinChat: vi.fn(async (chatId: string) => chat(chatId, { pinned: false })),
      archiveChat: vi.fn(async (chatId: string) => chat(chatId, { archived: true })),
      unarchiveChat: vi.fn(async (chatId: string) => chat(chatId, { archived: false })),
      deleteChat: vi.fn(async () => undefined),
    };
    const notify = { success: vi.fn(), error: vi.fn() };
    const value: ChatActionsContext = { workspaceId: "ws-1", queryClient, api: fake, notify: notify as never };
    return { value, fake, notify, queryClient };
  }

  it("archives with Undo in the toast, and Undo brings it back", async () => {
    const { value, fake, notify, queryClient } = context();
    queryClient.setQueryData(queryKeys.chats("ws-1"), [chat("a"), chat("b")]);
    queryClient.setQueryData(archivedChatsQuery("ws-1").queryKey, []);
    expect((await archiveChat(value, chat("a", { title: "Q4 plan" })))?.archived).toBe(true);
    expect(fake.archiveChat).toHaveBeenCalledWith("a");
    // The list and the archived chats are read again; the chat holds what the API answered.
    expect(queryClient.getQueryState(queryKeys.chats("ws-1"))?.isInvalidated).toBe(true);
    expect(queryClient.getQueryState(archivedChatsQuery("ws-1").queryKey)?.isInvalidated).toBe(true);
    expect(queryClient.getQueryData<Chat>(queryKeys.chat("a"))?.archived).toBe(true);
    const [message, options] = notify.success.mock.calls[0] as [string, { action: { label: string; onClick: () => void } }];
    expect(message).toBe("Archived Q4 plan");
    expect(options.action.label).toBe("Undo");

    options.action.onClick();
    await vi.waitFor(() => expect(fake.unarchiveChat).toHaveBeenCalledWith("a"));
  });

  it("says why a pin was refused, past 20 pinned chats", async () => {
    const { value, fake, notify } = context();
    fake.pinChat.mockRejectedValueOnce(
      new ApiError("api", 409, "conflict", "You can pin up to 20 chats. Unpin one to pin this one.", { error: { details: { limit: 20 } } }),
    );
    expect(await pinChat(value, chat("a"))).toBeNull();
    expect(notify.error).toHaveBeenCalledWith("Couldn't pin the chat", { description: "You can pin up to 20 chats. Unpin one to pin this one." });
    expect(notify.success).not.toHaveBeenCalled();
  });

  it("pins and unpins without a toast", async () => {
    const { value, fake, notify } = context();
    expect((await pinChat(value, chat("a")))?.pinned).toBe(true);
    expect((await unpinChat(value, chat("a", { pinned: true })))?.pinned).toBe(false);
    expect(fake.pinChat).toHaveBeenCalledWith("a");
    expect(fake.unpinChat).toHaveBeenCalledWith("a");
    expect(notify.success).not.toHaveBeenCalled();
  });

  it("deletes: the open chat goes first, then its queries, and it leaves every list", async () => {
    const { value, fake, notify, queryClient } = context();
    queryClient.setQueryData(queryKeys.chats("ws-1"), [chat("a"), chat("b")]);
    queryClient.setQueryData(queryKeys.chat("a"), chat("a"));
    queryClient.setQueryData(queryKeys.messages("a"), []);
    const seen: Array<[string, boolean]> = [];
    await deleteChat(value, chat("a", { title: "Q4 plan" }), (chatId) => seen.push([chatId, queryClient.getQueryData(queryKeys.chat("a")) !== undefined]));
    expect(fake.deleteChat).toHaveBeenCalledWith("a");
    // Leaving ran while the chat was still cached: nothing asked for it after it was gone.
    expect(seen).toEqual([["a", true]]);
    expect(queryClient.getQueryData(queryKeys.chat("a"))).toBeUndefined();
    expect(queryClient.getQueryData(queryKeys.messages("a"))).toBeUndefined();
    expect(queryClient.getQueryData<Chat[]>(queryKeys.chats("ws-1"))?.map((item) => item.id)).toEqual(["b"]);
    expect(notify.success).toHaveBeenCalledWith("Deleted Q4 plan");
  });

  it("keeps the chat when the API refuses, and throws for the dialog to say why", async () => {
    const { value, fake, notify, queryClient } = context();
    queryClient.setQueryData(queryKeys.chats("ws-1"), [chat("a")]);
    fake.deleteChat.mockRejectedValueOnce(new ApiError("api", 403, "forbidden", "Only the chat's creator, or an owner or admin, can delete it."));
    const leave = vi.fn();
    await expect(deleteChat(value, chat("a"), leave)).rejects.toThrow("Only the chat's creator");
    expect(leave).not.toHaveBeenCalled();
    expect(queryClient.getQueryData<Chat[]>(queryKeys.chats("ws-1"))).toHaveLength(1);
    expect(notify.success).not.toHaveBeenCalled();
  });
});

describe("the endpoints", () => {
  afterEach(() => vi.restoreAllMocks());

  it("pins, archives and deletes on the chat's routes, and lists the archived ones", async () => {
    const request = vi.spyOn(api, "request").mockResolvedValue(undefined as never);
    await chatsApi.pinChat("c 1");
    await chatsApi.unpinChat("c1");
    await chatsApi.archiveChat("c1");
    await chatsApi.unarchiveChat("c1");
    await chatsApi.deleteChat("c1");
    await chatsApi.listChats("ws-1", { archived: true });
    await chatsApi.listChats("ws-1");
    expect(request.mock.calls).toEqual([
      ["PUT", "/v1/chats/c%201/pin"],
      ["DELETE", "/v1/chats/c1/pin"],
      ["PUT", "/v1/chats/c1/archive"],
      ["DELETE", "/v1/chats/c1/archive"],
      ["DELETE", "/v1/chats/c1"],
      ["GET", "/v1/workspaces/ws-1/chats?archived=true"],
      ["GET", "/v1/workspaces/ws-1/chats"],
    ]);
  });
});
