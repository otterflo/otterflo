import { infiniteQueryOptions, queryOptions, type InfiniteData, type QueryClient } from "@tanstack/react-query";
import { api } from "@/lib/api";
import { queryKeys } from "@/lib/api/queries";
import type { Chat, ChatFilesToken, FromChatsToken, Member, Message, MessageDelivery, MessageRating, PostMessageInput } from "@/lib/api/types";
import { isApiError } from "@/lib/http/errors";
import { chatFocusApi } from "./focus-api";
import { parseApproval, parseApprovals, type Approval, type ApprovalDecision, type ApprovalStatus, type Run } from "./run-types";

/*
 * The chat and run endpoints the chat screens use (contracts/product-api.md, "Chats", and
 * contracts/agent-runs.md), on the app's API client. The agents list, the agent settings and the
 * model providers are the settings screens' queries (features/settings/api.ts), shared.
 */

const ws = (workspaceId: string) => `/v1/workspaces/${encodeURIComponent(workspaceId)}`;
const chat = (chatId: string) => `/v1/chats/${encodeURIComponent(chatId)}`;
const run = (runId: string) => `/v1/runs/${encodeURIComponent(runId)}`;

/** Messages come a page at a time, the newest first (contracts/product-api.md, "Chats"). */
export const MESSAGE_PAGE = 200;

/** Chat sharing (contracts/chat-sharing.md): members, their access, and the share check. */

export type ChatAccess = "reply" | "view";

export interface ChatPerson {
  userId: string;
  name: string;
  image: string | null;
}

export interface ChatMember extends ChatPerson {
  access: ChatAccess;
  /** Null once the person who added them is deleted. */
  addedBy: { userId: string; name: string } | null;
  addedAt: string;
}

export interface ChatMembers {
  creator: ChatPerson;
  members: ChatMember[];
}

/**
 * `POST /v1/chats/:chatId/share-check`: the folders each person can't open, and the data sources
 * they'd see less of, with how much in each.
 */
export interface ShareCheck {
  people: Array<{
    userId: string;
    hidden: Array<{ rootId: string; name: string; items: number }>;
    /** Servers before data sources leave it out. */
    dataSources?: Array<{ sourceId: string; name: string; items: number }>;
    /** App accounts the chat's agents used that they couldn't use. Servers before plugins leave it out. */
    plugins?: Array<{ accountId: string; name: string; items: number }>;
  }>;
}

export interface ListRunsQuery {
  /** `active`, `all`, or statuses separated by commas. */
  status?: string;
  /** `me`: only the caller's runs, which members may list too. */
  startedBy?: "me";
  limit?: number;
}

export const chatsApi = {
  /**
   * The person's chats, pinned ones first (contracts/product-api.md, "Pin, archive and delete").
   * With `file`, only chats that attached that file or whose runs changed its path (W92); with
   * `archived`, only the ones they archived.
   */
  listChats: (workspaceId: string, filter?: { file?: string; path?: string; archived?: boolean }) => {
    const params = new URLSearchParams();
    if (filter?.file) {
      params.set("file", filter.file);
      if (filter.path) params.set("path", filter.path);
    }
    if (filter?.archived) params.set("archived", "true");
    const search = params.toString();
    return api.request<Chat[]>("GET", `${ws(workspaceId)}/chats${search ? `?${search}` : ""}`);
  },
  /** Pins or unpins the chat for the caller. At most 20 pinned: the 21st is `409`. */
  pinChat: (chatId: string) => api.request<Chat>("PUT", `${chat(chatId)}/pin`),
  unpinChat: (chatId: string) => api.request<Chat>("DELETE", `${chat(chatId)}/pin`),
  /** Archives the chat for the caller, or brings it back. */
  archiveChat: (chatId: string) => api.request<Chat>("PUT", `${chat(chatId)}/archive`),
  unarchiveChat: (chatId: string) => api.request<Chat>("DELETE", `${chat(chatId)}/archive`),
  /** Deletes the chat for everyone: its creator, owners and admins. A run at work stops first. */
  deleteChat: (chatId: string) => api.request<void>("DELETE", chat(chatId)),
  /** With `focusId`, a chat focused on that teamspace or project (./focus-api.ts; servers with chat focus only). */
  createChat: (workspaceId: string, title?: string, options: { focusId?: string | null } = {}): Promise<Chat> =>
    options.focusId
      ? chatFocusApi.createChat(workspaceId, { title, focusId: options.focusId })
      : api.request<Chat>("POST", `${ws(workspaceId)}/chats`, title ? { title } : {}),
  getChat: (chatId: string) => api.request<Chat>("GET", chat(chatId)),
  /** The creator's alone (`403` for members). Null clears the title; the chat keeps its place. */
  renameChat: (chatId: string, title: string | null) => api.request<Chat>("PATCH", chat(chatId), { title }),
  /**
   * A storage token naming only the chat's own files root (contracts/product-api.md, "Pasting and
   * dropping files into a message"): its creator and reply members can add files, view members read.
   */
  chatFilesToken: (chatId: string) => api.request<ChatFilesToken>("POST", `${chat(chatId)}/files-token`),
  /**
   * From chats (contracts/product-api.md, "From chats"): the chats with files the person reads, newest
   * first, and a token that lists and reads their roots, never writes.
   */
  fromChatsToken: (workspaceId: string) => api.request<FromChatsToken>("POST", `${ws(workspaceId)}/from-chats-token`),
  /** A page of messages, oldest first: the newest `limit`, or with `before` the ones before that message. */
  listMessages: (chatId: string, page: { before?: string | null; limit?: number } = {}) => {
    const params = new URLSearchParams({ limit: String(page.limit ?? MESSAGE_PAGE) });
    if (page.before) params.set("before", page.before);
    return api.request<Message[]>("GET", `${chat(chatId)}/messages?${params}`);
  },
  postMessage: (chatId: string, input: PostMessageInput) => api.request<Message>("POST", `${chat(chatId)}/messages`, input),
  /**
   * A message to the run at work in its chat (contracts/agent-runs.md, "Messages while a run
   * works"): `steer` reaches the agent after its current step, `follow_up` after its current work.
   * A run that just ended takes it as the chat's next message, as `postMessage` would.
   */
  sendRunMessage: (runId: string, input: PostMessageInput & { delivery: MessageDelivery["mode"] }) =>
    api.request<Message>("POST", `${run(runId)}/messages`, input),
  /** Takes back a message sent while the agent worked, before the agent has it (`409` once it does). */
  removeQueuedMessage: (chatId: string, messageId: string) =>
    api.request<void>("DELETE", `${chat(chatId)}/messages/${encodeURIComponent(messageId)}`),
  /**
   * The reader's own Good answer or Bad answer on an agent's answer, or null to take it back
   * (contracts/product-api.md, "Rating an answer"). Anyone who reads the chat may.
   */
  rateMessage: (chatId: string, messageId: string, rating: MessageRating | null) => {
    const path = `${chat(chatId)}/messages/${encodeURIComponent(messageId)}/rating`;
    return rating ? api.request<unknown>("PUT", path, { value: rating }) : api.request<void>("DELETE", path);
  },

  getRun: (runId: string) => api.request<Run>("GET", run(runId)),
  stopRun: (runId: string) => api.request<void>("POST", `${run(runId)}/stop`),
  listRuns: (workspaceId: string, query: ListRunsQuery = {}) => {
    const params = new URLSearchParams();
    if (query.status) params.set("status", query.status);
    if (query.startedBy) params.set("startedBy", query.startedBy);
    if (query.limit) params.set("limit", String(query.limit));
    const search = params.toString();
    return api.request<Run[]>("GET", `${ws(workspaceId)}/runs${search ? `?${search}` : ""}`);
  },

  /**
   * The caller's approvals, newest answered first: pending (the default), all, or the statuses
   * given (`["allowed", "denied", "expired"]` for what they handled), answered or asked at or
   * after `since`. Read as `parseApproval` reads them: a cut input is marked, a hidden card kept.
   */
  listApprovals: async (
    workspaceId: string,
    status: "pending" | "all" | readonly ApprovalStatus[] = "pending",
    options: { since?: string; limit?: number } = {},
  ): Promise<Approval[]> => {
    const params = new URLSearchParams({ status: typeof status === "string" ? status : status.join(",") });
    if (options.since) params.set("since", options.since);
    if (options.limit) params.set("limit", String(options.limit));
    return parseApprovals(await api.request<unknown>("GET", `${ws(workspaceId)}/approvals?${params}`));
  },
  /**
   * `inputs`: a write card's edited calls, one per item, null for one taken out (contracts/plugins.md, "Answers").
   * `cancel`: a plan card's Cancel, with `deny`: it ends the run (./plan.ts).
   */
  decideApproval: async (
    approvalId: string,
    decision: ApprovalDecision,
    message?: string,
    inputs?: Array<Record<string, unknown> | null>,
    options: { cancel?: boolean } = {},
  ): Promise<Approval> => {
    const answer = await api.request<unknown>("POST", `/v1/approvals/${encodeURIComponent(approvalId)}`, {
      decision,
      ...(message?.trim() ? { message: message.trim() } : {}),
      ...(inputs ? { inputs } : {}),
      ...(options.cancel ? { cancel: true } : {}),
    });
    const parsed = parseApproval(answer);
    if (!parsed) throw new Error("The answer was saved, but it came back in a form this page can't read. Reload to see it.");
    return parsed;
  },

  listMembers: (workspaceId: string) => api.request<Member[]>("GET", `${ws(workspaceId)}/members`),

  /** Who a chat is shared with. Null: this server can't share chats yet (404). */
  getChatMembers: async (chatId: string): Promise<ChatMembers | null> => {
    try {
      return await api.request<ChatMembers>("GET", `${chat(chatId)}/members`);
    } catch (error) {
      if (isApiError(error, "not_found")) return null;
      throw error;
    }
  },
  /** Adds people or changes their access; people not listed stay as they are. */
  putChatMembers: (chatId: string, people: Array<{ userId: string; access: ChatAccess }>) =>
    api.request<ChatMembers>("PUT", `${chat(chatId)}/members`, { people }),
  removeChatMember: (chatId: string, userId: string) =>
    api.request<void>("DELETE", `${chat(chatId)}/members/${encodeURIComponent(userId)}`),
  shareCheck: (chatId: string, userIds: string[]) => api.request<ShareCheck>("POST", `${chat(chatId)}/share-check`, { userIds }),
};

export const chatKeys = {
  activeRuns: (workspaceId: string, scope: "all" | "me") => ["workspaces", workspaceId, "runs", "active", scope] as const,
  /** Every approvals list of the workspace, pending ones included: refresh them all after an answer. */
  allApprovals: (workspaceId: string) => ["workspaces", workspaceId, "approvals"] as const,
  approvals: (workspaceId: string, status: string, since?: string) =>
    ["workspaces", workspaceId, "approvals", status, ...(since ? [since] : [])] as const,
  chatMembers: (chatId: string) => ["chats", chatId, "members"] as const,
  /** Under the messages key, so refreshing the messages refreshes every page. */
  messagePages: (chatId: string) => [...queryKeys.messages(chatId), "pages"] as const,
};

export const chatsListQuery = (workspaceId: string) =>
  queryOptions({ queryKey: queryKeys.chats(workspaceId), queryFn: () => chatsApi.listChats(workspaceId) });

/** The chats the person archived, under the list's key: refreshing the list refreshes these too. */
export const archivedChatsQuery = (workspaceId: string) =>
  queryOptions({ queryKey: [...queryKeys.chats(workspaceId), "archived"], queryFn: () => chatsApi.listChats(workspaceId, { archived: true }) });

export const chatQuery = (chatId: string) =>
  queryOptions({ queryKey: queryKeys.chat(chatId), queryFn: () => chatsApi.getChat(chatId) });

/** The `before` for the page older than this one; undefined when this one reached the start. */
export function earlierPage(page: readonly Message[]): string | undefined {
  return page.length >= MESSAGE_PAGE ? page[0]?.id : undefined;
}

/**
 * A chat's messages, a page at a time: the newest page first, then older ones on "Load earlier"
 * (`fetchNextPage`). A refresh reads every loaded page again from the newest, so messages that
 * moved out of the newest page as new ones came in aren't lost between pages.
 */
export const messagePagesQuery = (chatId: string) =>
  infiniteQueryOptions({
    queryKey: chatKeys.messagePages(chatId),
    queryFn: ({ pageParam }) => chatsApi.listMessages(chatId, { before: pageParam }),
    initialPageParam: null as string | null,
    getNextPageParam: earlierPage,
  });

/** The messages loaded so far, oldest first, each once. */
export function chatHistory(data: Pick<InfiniteData<Message[]>, "pages"> | undefined): Message[] {
  if (!data) return [];
  const seen = new Set<string>();
  const history: Message[] = [];
  for (let index = data.pages.length - 1; index >= 0; index--) {
    for (const message of data.pages[index] ?? []) {
      if (seen.has(message.id)) continue;
      seen.add(message.id);
      history.push(message);
    }
  }
  return history;
}

/** Changes the newest page, where a new message lands; older pages stay as they are. */
export function updateNewestMessages(queryClient: QueryClient, chatId: string, update: (messages: Message[] | undefined) => Message[]): void {
  queryClient.setQueryData<InfiniteData<Message[], string | null>>(chatKeys.messagePages(chatId), (data) =>
    data ? { ...data, pages: [update(data.pages[0]), ...data.pages.slice(1)] } : { pages: [update(undefined)], pageParams: [null] },
  );
}

/** A message's new rating in every loaded page of its chat, so the answer keeps it when the chat redraws. */
export function applyRating(queryClient: QueryClient, chatId: string, messageId: string, rating: MessageRating | null): void {
  queryClient.setQueryData<InfiniteData<Message[], string | null>>(chatKeys.messagePages(chatId), (data) =>
    data ? { ...data, pages: data.pages.map((page) => page.map((message) => (message.id === messageId ? { ...message, myRating: rating } : message))) } : data,
  );
}

/**
 * A renamed chat in the caches: the chat itself and its row in the list, which keeps its place
 * (renaming doesn't move `updatedAt`).
 */
export function applyRenamedChat(queryClient: QueryClient, workspaceId: string, renamed: Chat): void {
  queryClient.setQueryData<Chat>(queryKeys.chat(renamed.id), (current) => (current ? { ...current, ...renamed } : renamed));
  queryClient.setQueryData<Chat[]>(queryKeys.chats(workspaceId), (chats) =>
    chats?.map((item) => (item.id === renamed.id ? { ...item, title: renamed.title } : item)),
  );
}

/** A title as the API takes it: 1 to 200 characters, or null to clear it. */
export function chatTitleInput(title: string): string | null {
  const trimmed = title.replace(/\s+/g, " ").trim();
  return trimmed ? trimmed.slice(0, 200) : null;
}

/**
 * What renaming a chat sends (W33): the new title, or null to clear it (back to "New chat"); or
 * nothing at all when the typed title is the one it has.
 */
export function renameChange(current: string | null | undefined, typed: string): { title: string | null } | null {
  const title = chatTitleInput(typed);
  return title === (current ?? null) ? null : { title };
}

export const membersQuery = (workspaceId: string) =>
  queryOptions({ queryKey: queryKeys.members(workspaceId), queryFn: () => chatsApi.listMembers(workspaceId), staleTime: 60_000 });

export const chatMembersQuery = (chatId: string) =>
  queryOptions({ queryKey: chatKeys.chatMembers(chatId), queryFn: () => chatsApi.getChatMembers(chatId), staleTime: 60_000 });

/** Who a member without access should ask (contracts/chat-sharing.md: 403 with `details.creator`). */
export function chatCreatorFromError(error: unknown): { userId: string; name: string } | null {
  if (!isApiError(error) || error.status !== 403) return null;
  const details = (error.body as { error?: { details?: { creator?: unknown } } } | undefined)?.error?.details;
  const creator = details?.creator as { userId?: unknown; name?: unknown } | undefined;
  return typeof creator?.userId === "string" ? { userId: creator.userId, name: typeof creator.name === "string" ? creator.name : "" } : null;
}
