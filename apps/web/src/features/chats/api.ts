import { queryOptions } from "@tanstack/react-query";
import { api } from "@/lib/api";
import { queryKeys } from "@/lib/api/queries";
import type { Chat, Member, Message, PostMessageInput } from "@/lib/api/types";
import { isApiError } from "@/lib/http/errors";
import type { AgentOption, ModelProvider } from "./agents";
import type { Approval, ApprovalDecision, ModelRef, Run } from "./run-types";

/*
 * The chat and run endpoints the chat screens use (contracts/product-api.md, "Chats", and
 * contracts/agent-runs.md), on the app's API client.
 */

const ws = (workspaceId: string) => `/v1/workspaces/${encodeURIComponent(workspaceId)}`;
const chat = (chatId: string) => `/v1/chats/${encodeURIComponent(chatId)}`;
const run = (runId: string) => `/v1/runs/${encodeURIComponent(runId)}`;

export interface AgentSettings {
  defaultAgent: string | null;
  defaultModel: ModelRef;
  defaultBudget: { maxCostCents: number; maxMinutes: number };
  maxRunMode: string;
  agents: AgentOption[];
}

/*
 * Chat sharing, from contracts/chat-sharing.md (agreed, not built yet). Everything here is read
 * as optional: a server without it answers 404 and the share dialog keeps Share off.
 */

export type ChatAccess = "reply" | "view";

export interface ChatPerson {
  userId: string;
  name: string;
  image: string | null;
}

export interface ChatMember extends ChatPerson {
  access: ChatAccess;
  addedBy: { userId: string; name: string };
  addedAt: string;
}

export interface ChatMembers {
  creator: ChatPerson;
  members: ChatMember[];
}

/** `POST /v1/chats/:chatId/share-check`: the folders each person can't open, with how much in each. */
export interface ShareCheck {
  people: Array<{ userId: string; hidden: Array<{ rootId: string; name: string; items: number }> }>;
}

export interface ListRunsQuery {
  /** `active`, `all`, or statuses separated by commas. */
  status?: string;
  /** `me`: only the caller's runs, which members may list too. */
  startedBy?: "me";
  limit?: number;
}

export const chatsApi = {
  listChats: (workspaceId: string) => api.request<Chat[]>("GET", `${ws(workspaceId)}/chats`),
  createChat: (workspaceId: string, title?: string) =>
    api.request<Chat>("POST", `${ws(workspaceId)}/chats`, title ? { title } : {}),
  getChat: (chatId: string) => api.request<Chat>("GET", chat(chatId)),
  listMessages: (chatId: string) => api.request<Message[]>("GET", `${chat(chatId)}/messages`),
  postMessage: (chatId: string, input: PostMessageInput) => api.request<Message>("POST", `${chat(chatId)}/messages`, input),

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

  listApprovals: (workspaceId: string, status: "pending" | "all" = "pending") =>
    api.request<Approval[]>("GET", `${ws(workspaceId)}/approvals?status=${status}`),
  decideApproval: (approvalId: string, decision: ApprovalDecision, message?: string) =>
    api.request<Approval>("POST", `/v1/approvals/${encodeURIComponent(approvalId)}`, {
      decision,
      ...(message?.trim() ? { message: message.trim() } : {}),
    }),

  agentSettings: (workspaceId: string) => api.request<AgentSettings>("GET", `${ws(workspaceId)}/agent-settings`),
  /** Newer servers list agents with the model providers each takes; older ones answer 404. */
  listAgents: async (workspaceId: string): Promise<AgentOption[] | null> => {
    try {
      return await api.request<AgentOption[]>("GET", `${ws(workspaceId)}/agents`);
    } catch (error) {
      if (isApiError(error, "not_found")) return null;
      throw error;
    }
  },
  listModelProviders: (workspaceId: string) => api.request<ModelProvider[]>("GET", `${ws(workspaceId)}/model-providers`),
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
  agentSettings: (workspaceId: string) => ["workspaces", workspaceId, "agent-settings"] as const,
  agents: (workspaceId: string) => ["workspaces", workspaceId, "agents"] as const,
  modelProviders: (workspaceId: string) => ["workspaces", workspaceId, "model-providers"] as const,
  activeRuns: (workspaceId: string, scope: "all" | "me") => ["workspaces", workspaceId, "runs", "active", scope] as const,
  approvals: (workspaceId: string, status: "pending" | "all") => ["workspaces", workspaceId, "approvals", status] as const,
  chatMembers: (chatId: string) => ["chats", chatId, "members"] as const,
};

export const chatsListQuery = (workspaceId: string) =>
  queryOptions({ queryKey: queryKeys.chats(workspaceId), queryFn: () => chatsApi.listChats(workspaceId) });

export const chatQuery = (chatId: string) =>
  queryOptions({ queryKey: queryKeys.chat(chatId), queryFn: () => chatsApi.getChat(chatId) });

export const messagesQuery = (chatId: string) =>
  queryOptions({ queryKey: queryKeys.messages(chatId), queryFn: () => chatsApi.listMessages(chatId) });

export const agentSettingsQuery = (workspaceId: string) =>
  queryOptions({
    queryKey: chatKeys.agentSettings(workspaceId),
    queryFn: () => chatsApi.agentSettings(workspaceId),
    // Coding agents turn on and off as workers report their images.
    staleTime: 60_000,
  });

/** The agents with the model providers each takes, on servers that list them. */
export const agentsQuery = (workspaceId: string) =>
  queryOptions({ queryKey: chatKeys.agents(workspaceId), queryFn: () => chatsApi.listAgents(workspaceId), staleTime: 60_000 });

export const modelProvidersQuery = (workspaceId: string) =>
  queryOptions({
    queryKey: chatKeys.modelProviders(workspaceId),
    queryFn: () => chatsApi.listModelProviders(workspaceId),
    staleTime: 60_000,
  });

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

/** The workspace's agents for a chat: the `/agents` list when the server has it, else agent-settings'. */
export function mergeAgents(settings: AgentSettings | undefined, agents: AgentOption[] | null | undefined): AgentOption[] | undefined {
  if (agents) return agents;
  return settings?.agents;
}
