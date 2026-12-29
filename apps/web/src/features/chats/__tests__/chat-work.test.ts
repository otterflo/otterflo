import { QueryClient } from "@tanstack/react-query";
import { afterEach, describe, expect, it, vi } from "vitest";
import { api } from "@/lib/api";
import { queryKeys } from "@/lib/api/queries";
import type { Chat } from "@/lib/api/types";
import { ApiError } from "@/lib/http/errors";
import { deleteChat } from "../chat-actions";
import { chatWorkKey, chatWorkQuery, type ChatWork } from "../chat-work";

const WS = "ws_1";

const work = (chatId: string): ChatWork => ({
  chatId,
  about: { kind: "repo", name: "api", path: "/Engineering/api", nodeId: "node-api", teamId: "team-eng", mountId: "mount-api", branch: "otterflo/chat-4f0e2a77-rate-limits" },
  changes: { added: 64, removed: 21, files: 3 },
  pullRequest: null,
});

const client = () => new QueryClient({ defaultOptions: { queries: { retry: false } } });
const stale = (queryClient: QueryClient, key: readonly unknown[]) => queryClient.getQueryState(key)?.isInvalidated;

afterEach(() => void vi.restoreAllMocks());

describe("chatWorkQuery", () => {
  it("answers each chat's work by its id", async () => {
    const request = vi.spyOn(api, "request").mockResolvedValue({ items: [work("chat-1"), work("chat-2")] } as never);
    const answer = await client().fetchQuery(chatWorkQuery(WS));
    expect(request).toHaveBeenCalledWith("GET", "/v1/workspaces/ws_1/chat-work");
    expect(answer).toEqual({ "chat-1": work("chat-1"), "chat-2": work("chat-2") });
    expect(answer["chat-3"]).toBeUndefined();
  });

  it("keeps a row's object while its chat says the same, so only the rows that changed draw again", async () => {
    const queryClient = client();
    const request = vi.spyOn(api, "request").mockResolvedValue({ items: [work("chat-1"), work("chat-2")] } as never);
    // What a screen reads: the kept answer.
    const read = async () => {
      await queryClient.fetchQuery({ ...chatWorkQuery(WS), staleTime: 0 });
      return queryClient.getQueryData(chatWorkQuery(WS).queryKey)!;
    };
    const before = await read();
    request.mockResolvedValue({ items: [work("chat-1"), { ...work("chat-2"), changes: { added: 70, removed: 21, files: 3 } }] } as never);
    const after = await read();
    expect(after["chat-1"]).toBe(before["chat-1"]);
    expect(after["chat-2"]?.changes?.added).toBe(70);
  });

  it("answers nothing on a server from before the route, and still says when it failed", async () => {
    const request = vi.spyOn(api, "request").mockRejectedValue(new ApiError("api", 404, "not_found", "Cannot GET /v1/workspaces/ws_1/chat-work"));
    expect(await client().fetchQuery(chatWorkQuery(WS))).toEqual({});
    request.mockRejectedValue(new ApiError("api", 500, "server_error", "500 error"));
    await expect(client().fetchQuery(chatWorkQuery(WS))).rejects.toThrow("500 error");
  });

  it("is read again with the chat list, and a deleted chat's rewrite of the lists leaves it whole", async () => {
    const queryClient = client();
    queryClient.setQueryData(chatWorkQuery(WS).queryKey, { "chat-1": work("chat-1") });
    queryClient.setQueryData(chatWorkQuery("ws_2").queryKey, {});
    await queryClient.invalidateQueries({ queryKey: queryKeys.chats(WS) });
    expect(stale(queryClient, chatWorkKey(WS))).toBe(true);
    expect(stale(queryClient, chatWorkKey("ws_2"))).toBe(false);

    queryClient.setQueryData(chatWorkQuery(WS).queryKey, { "chat-1": work("chat-1") });
    queryClient.setQueryData(queryKeys.chats(WS), [{ id: "chat-1" }]);
    await deleteChat({ workspaceId: WS, queryClient, api: { deleteChat: async () => undefined } as never, notify: { success: vi.fn(), error: vi.fn() } as never }, { id: "chat-1", title: "Rate limits" } as Chat);
    expect(queryClient.getQueryData(queryKeys.chats(WS))).toEqual([]);
    expect(queryClient.getQueryData(chatWorkKey(WS))).toEqual({ "chat-1": work("chat-1") });
    expect(stale(queryClient, chatWorkKey(WS))).toBe(true);
  });
});
