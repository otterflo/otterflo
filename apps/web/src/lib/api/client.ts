import { errorFromResponse, networkError } from "@/lib/http/errors";
import type {
  ApprovalSummary,
  AuthProviders,
  Chat,
  CreateApiKeyInput,
  CreateChatInput,
  CreateDesktopGrantInput,
  CreatedApiKey,
  CreateInvitationInput,
  CreateTeamInput,
  CreateWorkspaceInput,
  ApiKeySummary,
  DesktopGrant,
  Invitation,
  Me,
  Member,
  Message,
  PostMessageInput,
  StorageToken,
  Team,
  UpdateTeamInput,
  Workspace,
} from "./types";

export interface ApiClientOptions {
  /** `VITE_API_URL`, without a trailing slash. */
  baseUrl: string;
  fetch?: typeof fetch;
}

/**
 * Typed client for the product API (contracts/product-api.md). Requests carry the Better
 * Auth session cookie (`credentials: "include"`). Failures throw `ApiError`.
 */
export function createApiClient({ baseUrl, fetch: fetchImpl }: ApiClientOptions) {
  const doFetch = fetchImpl ?? ((input, init) => globalThis.fetch(input, init));
  const root = baseUrl.replace(/\/+$/, "");

  /** `options.headers`: more headers for one request, such as an `Idempotency-Key`. */
  async function request<T>(method: string, path: string, body?: unknown, options?: { headers?: Record<string, string> }): Promise<T> {
    const headers: Record<string, string> = { Accept: "application/json", ...options?.headers };
    if (body !== undefined) headers["Content-Type"] = "application/json";

    let response: Response;
    try {
      response = await doFetch(root + path, {
        method,
        credentials: "include",
        headers,
        body: body === undefined ? undefined : JSON.stringify(body),
      });
    } catch (cause) {
      throw networkError("api", cause);
    }

    if (!response.ok) throw await errorFromResponse("api", response);
    if (response.status === 204) return undefined as T;
    const text = await response.text();
    return (text ? JSON.parse(text) : undefined) as T;
  }

  const ws = (id: string) => `/v1/workspaces/${encodeURIComponent(id)}`;
  const chat = (id: string) => `/v1/chats/${encodeURIComponent(id)}`;

  return {
    request,

    health: () => request<{ status: "ok" }>("GET", "/health"),

    me: () => request<Me>("GET", "/v1/me"),

    /** Sign-in methods besides email and password (proposed endpoint; 404 means none). */
    authProviders: () => request<AuthProviders>("GET", "/v1/auth/providers"),

    /** Lets the desktop app sign in as the browser's person (contracts/desktop.md, "Signing in"). */
    createDesktopGrant: (input: CreateDesktopGrantInput) => request<DesktopGrant>("POST", "/v1/desktop/grants", input),

    // Workspaces. Creating one also creates its storage side and the General team,
    // and makes it the active workspace.
    createWorkspace: (input: CreateWorkspaceInput) => request<Workspace>("POST", "/v1/workspaces", input),
    getWorkspace: (workspaceId: string) => request<Workspace>("GET", ws(workspaceId)),
    listMembers: (workspaceId: string) => request<Member[]>("GET", `${ws(workspaceId)}/members`),

    // Invitations (owners and admins). The email links to WEB_URL/invite/:invitationId.
    createInvitation: (workspaceId: string, input: CreateInvitationInput) =>
      request<Invitation>("POST", `${ws(workspaceId)}/invitations`, input),

    // The caller's pending approvals, for the Inbox (contracts/agent-runs.md).
    listPendingApprovals: (workspaceId: string) =>
      request<ApprovalSummary[]>("GET", `${ws(workspaceId)}/approvals?status=pending`),

    // Teams (team folders).
    listTeams: (workspaceId: string) => request<Team[]>("GET", `${ws(workspaceId)}/teams`),
    createTeam: (workspaceId: string, input: CreateTeamInput) =>
      request<Team>("POST", `${ws(workspaceId)}/teams`, input),
    updateTeam: (workspaceId: string, teamId: string, input: UpdateTeamInput) =>
      request<Team>("PATCH", `${ws(workspaceId)}/teams/${encodeURIComponent(teamId)}`, input),
    addTeamMember: (workspaceId: string, teamId: string, userId: string) =>
      request<void>("POST", `${ws(workspaceId)}/teams/${encodeURIComponent(teamId)}/members`, { userId }),
    removeTeamMember: (workspaceId: string, teamId: string, userId: string) =>
      request<void>(
        "DELETE",
        `${ws(workspaceId)}/teams/${encodeURIComponent(teamId)}/members/${encodeURIComponent(userId)}`,
      ),

    // Storage access tokens, valid for one workspace for ten minutes.
    createStorageToken: (workspaceId: string) => request<StorageToken>("POST", `${ws(workspaceId)}/storage-token`),
    /** A ticket to move a node into another team folder (contracts/access-token.md, "Move tickets"): send it with the move. */
    createMoveTicket: (workspaceId: string, input: { nodeId: string; parentId: string }) =>
      request<{ ticket: string; expiresAt: string }>("POST", `${ws(workspaceId)}/move-tickets`, input),

    // Chats. Persistence only for now; agent replies come in the next milestone.
    listChats: (workspaceId: string) => request<Chat[]>("GET", `${ws(workspaceId)}/chats`),
    createChat: (workspaceId: string, input: CreateChatInput = {}) =>
      request<Chat>("POST", `${ws(workspaceId)}/chats`, input),
    getChat: (chatId: string) => request<Chat>("GET", chat(chatId)),
    listMessages: (chatId: string) => request<Message[]>("GET", `${chat(chatId)}/messages`),
    postMessage: (chatId: string, input: PostMessageInput) =>
      request<Message>("POST", `${chat(chatId)}/messages`, input),

    // API keys for MCP clients. The secret is returned once, on create.
    listApiKeys: (workspaceId: string) => request<ApiKeySummary[]>("GET", `${ws(workspaceId)}/api-keys`),
    createApiKey: (workspaceId: string, input: CreateApiKeyInput) =>
      request<CreatedApiKey>("POST", `${ws(workspaceId)}/api-keys`, input),
    deleteApiKey: (workspaceId: string, keyId: string) =>
      request<void>("DELETE", `${ws(workspaceId)}/api-keys/${encodeURIComponent(keyId)}`),
  };
}

export type ApiClient = ReturnType<typeof createApiClient>;
