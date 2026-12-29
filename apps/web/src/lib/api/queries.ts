import { queryOptions, useMutation, useQueryClient } from "@tanstack/react-query";
import { forgetPerson, storagePerson } from "@/lib/person-storage";
import { authClient, authErrorMessage } from "@/lib/auth/auth-client";
import { signOutHere } from "@/lib/auth/sign-out";
import { isApiError } from "@/lib/http/errors";
import { api } from "./index";
import type {
  AuthProviders,
  CreateApiKeyInput,
  CreateChatInput,
  CreateInvitationInput,
  CreateTeamInput,
  CreateWorkspaceInput,
  Me,
  Message,
  PostMessageInput,
  UpdateTeamInput,
  WorkspaceSummary,
} from "./types";
import { turnstileHeaders } from "@/features/auth/turnstile-client";

export const queryKeys = {
  me: ["me"] as const,
  authProviders: ["auth-providers"] as const,
  workspace: (workspaceId: string) => ["workspaces", workspaceId] as const,
  members: (workspaceId: string) => ["workspaces", workspaceId, "members"] as const,
  teams: (workspaceId: string) => ["workspaces", workspaceId, "teams"] as const,
  chats: (workspaceId: string) => ["workspaces", workspaceId, "chats"] as const,
  apiKeys: (workspaceId: string) => ["workspaces", workspaceId, "api-keys"] as const,
  pendingApprovals: (workspaceId: string) => ["workspaces", workspaceId, "approvals", "pending"] as const,
  chat: (chatId: string) => ["chats", chatId] as const,
  messages: (chatId: string) => ["chats", chatId, "messages"] as const,
};

// Queries -------------------------------------------------------------------------------

export const meQuery = () => queryOptions({ queryKey: queryKeys.me, queryFn: () => api.me(), staleTime: 60_000 });

const NO_PROVIDERS: AuthProviders = { google: false, microsoft: false };

/** Google, Microsoft and other providers the API has turned on. An API without the endpoint offers none. */
export const authProvidersQuery = () =>
  queryOptions({
    queryKey: queryKeys.authProviders,
    queryFn: async () => {
      try {
        return { ...NO_PROVIDERS, ...(await api.authProviders()) };
      } catch (error) {
        if (isApiError(error, "not_found")) return NO_PROVIDERS;
        throw error;
      }
    },
    staleTime: 5 * 60_000,
  });

/** The caller's pending approvals: the Inbox count. */
export const pendingApprovalsQuery = (workspaceId: string) =>
  queryOptions({
    queryKey: queryKeys.pendingApprovals(workspaceId),
    queryFn: () => api.listPendingApprovals(workspaceId),
    refetchInterval: 30_000,
  });

export const workspaceQuery = (workspaceId: string) =>
  queryOptions({ queryKey: queryKeys.workspace(workspaceId), queryFn: () => api.getWorkspace(workspaceId) });

export const membersQuery = (workspaceId: string) =>
  queryOptions({ queryKey: queryKeys.members(workspaceId), queryFn: () => api.listMembers(workspaceId) });

export const teamsQuery = (workspaceId: string) =>
  queryOptions({ queryKey: queryKeys.teams(workspaceId), queryFn: () => api.listTeams(workspaceId) });

export const chatsQuery = (workspaceId: string) =>
  queryOptions({ queryKey: queryKeys.chats(workspaceId), queryFn: () => api.listChats(workspaceId) });

export const chatQuery = (chatId: string) =>
  queryOptions({ queryKey: queryKeys.chat(chatId), queryFn: () => api.getChat(chatId) });

export const messagesQuery = (chatId: string) =>
  queryOptions({ queryKey: queryKeys.messages(chatId), queryFn: () => api.listMessages(chatId) });

export const apiKeysQuery = (workspaceId: string) =>
  queryOptions({ queryKey: queryKeys.apiKeys(workspaceId), queryFn: () => api.listApiKeys(workspaceId) });

// Mutations -----------------------------------------------------------------------------

/** Better Auth client calls return `{ data, error }`; this throws the error instead. */
async function unwrap<T>(
  call: Promise<{ data: T; error: null } | { data: null; error: { code?: string; message?: string } }>,
): Promise<T> {
  const result = await call;
  if (result.error) {
    throw Object.assign(new Error(authErrorMessage(result.error)), { code: result.error.code });
  }
  return result.data as T;
}

export function useCreateWorkspace() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (input: CreateWorkspaceInput) => api.createWorkspace(input),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: queryKeys.me }),
  });
}

export function useSetActiveWorkspace() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (workspaceId: string) => unwrap(authClient.organization.setActive({ organizationId: workspaceId })),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: queryKeys.me }),
  });
}

export function useSignOut() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: signOutHere,
    onSettled: () => {
      queryClient.clear();
      // What this device kept for them (open tabs and the like) goes with them.
      forgetPerson(storagePerson());
    },
  });
}

/** Signs in with email and password. The next `me` load sees the new session. */
export function useSignIn() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (input: { email: string; password: string }) =>
      unwrap(authClient.signIn.email({ email: input.email, password: input.password })),
    onSuccess: () => queryClient.removeQueries({ queryKey: queryKeys.me }),
  });
}

/** Creates an account and signs in (email verification is off in development). */
export function useSignUp() {
  const queryClient = useQueryClient();
  return useMutation({
    // The Turnstile token, when the server asks for one (contracts/product-api.md, "Turnstile").
    mutationFn: (input: { name: string; email: string; password: string; turnstileToken?: string | null }) =>
      unwrap(
        authClient.signUp.email({
          name: input.name,
          email: input.email,
          password: input.password,
          fetchOptions: { headers: turnstileHeaders(input.turnstileToken) },
        }),
      ),
    onSuccess: () => queryClient.removeQueries({ queryKey: queryKeys.me }),
  });
}

/** The sign-in providers besides email: each shows a "Continue with …" button when the API has it on. */
export type SocialProvider = "google" | "microsoft";

/**
 * Starts Google or Microsoft sign-in. The browser leaves the app and comes back to `callbackURL`; one
 * that didn't finish comes back to this page with `?error=` (the invite-only refusal among them) and
 * `?via=` naming the provider, which it shows.
 */
export function useSocialSignIn() {
  return useMutation({
    mutationFn: ({ provider, callbackURL }: { provider: SocialProvider; callbackURL: string }) => {
      const here = new URL(window.location.href);
      here.searchParams.delete("error");
      here.searchParams.delete("error_description");
      here.searchParams.set("via", provider);
      return unwrap(authClient.signIn.social({ provider, callbackURL, errorCallbackURL: here.toString() }));
    },
  });
}

/** Invites people by email. Settles every address, so one bad address doesn't stop the rest. */
export function useInvite() {
  return useMutation({
    mutationFn: ({ workspaceId, invitations }: { workspaceId: string; invitations: CreateInvitationInput[] }) =>
      Promise.allSettled(invitations.map((input) => api.createInvitation(workspaceId, input))),
  });
}

export function useCreateTeam(workspaceId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (input: CreateTeamInput) => api.createTeam(workspaceId, input),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: queryKeys.teams(workspaceId) }),
  });
}

export function useUpdateTeam(workspaceId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ teamId, ...input }: UpdateTeamInput & { teamId: string }) =>
      api.updateTeam(workspaceId, teamId, input),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: queryKeys.teams(workspaceId) }),
  });
}

export function useTeamMembership(workspaceId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ teamId, userId, member }: { teamId: string; userId: string; member: boolean }) =>
      member ? api.addTeamMember(workspaceId, teamId, userId) : api.removeTeamMember(workspaceId, teamId, userId),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: queryKeys.teams(workspaceId) }),
  });
}

export function useCreateChat(workspaceId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (input: CreateChatInput = {}) => api.createChat(workspaceId, input),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: queryKeys.chats(workspaceId) }),
  });
}

export function usePostMessage(workspaceId: string, chatId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (input: PostMessageInput) => api.postMessage(chatId, input),
    onSuccess: (message) => {
      queryClient.setQueryData<Message[]>(queryKeys.messages(chatId), (messages) =>
        messages && !messages.some((m) => m.id === message.id) ? [...messages, message] : messages,
      );
      void queryClient.invalidateQueries({ queryKey: queryKeys.messages(chatId) });
      void queryClient.invalidateQueries({ queryKey: queryKeys.chats(workspaceId) });
    },
  });
}

export function useCreateApiKey(workspaceId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (input: CreateApiKeyInput) => api.createApiKey(workspaceId, input),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: queryKeys.apiKeys(workspaceId) }),
  });
}

export function useDeleteApiKey(workspaceId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (keyId: string) => api.deleteApiKey(workspaceId, keyId),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: queryKeys.apiKeys(workspaceId) }),
  });
}
