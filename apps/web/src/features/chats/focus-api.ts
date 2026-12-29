import type { Chat, Team } from "@/lib/api/types";
import { api } from "@/lib/api";
import { isApiError } from "@/lib/http/errors";

/*
 * A chat's focus (contracts/product-api.md, "A chat's focus"): the teamspace or project a chat
 * works within. Its runs start in that folder with its context, as a task there does: a
 * teamspace's instructions and memory, or a project's project.md and memory with its
 * teamspace's. `PATCH /v1/chats/:id { focusId }` sets or clears it, a new chat can be made with
 * one, and the chat answers `focus: { kind, id, name, path, teamId } | null`. Every call the
 * message box's folder chip makes is here (./focus-chip.tsx), and what it lists.
 *
 * Servers from before chat focus leave `focus` out of their chats: the chip hides there, so
 * nothing here is called against them. The picker lists the teamspaces and projects from the lists
 * the rest of the app uses (`GET /v1/workspaces/:id/teams` and `…/projects`); a server without the
 * projects list (404) hides the chip too.
 */

export type FocusKind = "team" | "project";

/** A chat's focus, as the chat carries it. `id` is the folder's node id: a team's root, or a project's folder. */
export interface ChatFocus {
  kind: FocusKind;
  id: string;
  name: string;
  path: string;
  /** The teamspace the folder is in (the team itself for a team focus). */
  teamId: string | null;
}

/** A chat as a server with chat focus sends it. */
export type ChatWithFocus = Chat & { focus?: ChatFocus | null };

/** The chat's focus: null for none, undefined where the server doesn't know chat focus. */
export function chatFocusOf(chat: Pick<ChatWithFocus, "focus"> | null | undefined): ChatFocus | null | undefined {
  if (!chat || !("focus" in chat) || chat.focus === undefined) return undefined;
  const focus = chat.focus;
  return focus && (focus.kind === "team" || focus.kind === "project") && typeof focus.id === "string" && typeof focus.name === "string" ? focus : null;
}

/**
 * Whether a new chat can be made in a folder. Only a server from before chat focus says otherwise, by
 * chats that don't carry `focus`; with no chats to go by, it can.
 */
export function takesChatFocus(chats: ReadonlyArray<Pick<ChatWithFocus, "focus">> | null | undefined): boolean {
  return !chats?.length || chats.some((chat) => chatFocusOf(chat) !== undefined);
}

/** Whether a list failed because the server has no such route. */
export const noSuchRoute = (error: unknown) => isApiError(error, "not_found") || (isApiError(error) && error.status === 404);

/** What the picker offers: the teamspaces the person is in and the projects they can open. */
export interface FocusOptions {
  teams: ChatFocus[];
  projects: ChatFocus[];
}

/**
 * The picker's options from the teams and projects lists: teamspaces the person is in (General
 * included), by the lists' order, and projects with a folder, by name. A team's focus is its root
 * folder, as the ask box's teamspace scope is.
 */
export function focusOptions(
  teams: readonly Pick<Team, "id" | "name" | "rootId" | "isGeneral" | "isMember">[] | null | undefined,
  projects: ReadonlyArray<{ nodeId: string | null; name: string; path: string; teamId: string | null }> | null | undefined,
): FocusOptions {
  return {
    teams: (teams ?? [])
      .filter((team) => team.isGeneral || team.isMember)
      .map((team) => ({ kind: "team" as const, id: team.rootId, name: team.name, path: `/${team.name}`, teamId: team.id })),
    projects: (projects ?? [])
      .flatMap((project) => (project.nodeId ? [{ kind: "project" as const, id: project.nodeId, name: project.name, path: project.path, teamId: project.teamId }] : []))
      .sort((a, b) => a.name.localeCompare(b.name)),
  };
}

const chat = (chatId: string) => `/v1/chats/${encodeURIComponent(chatId)}`;

export const chatFocusApi = {
  /** Sets the chat's focus (a team's or a project's folder), or clears it with null. Answers the chat. */
  setChatFocus: (chatId: string, focusId: string | null) => api.request<ChatWithFocus>("PATCH", chat(chatId), { focusId }),
  /** A new chat with a focus, for a new chat's first message (or its first pasted file, or the ask box). */
  createChat: (workspaceId: string, input: { title?: string; focusId: string }) =>
    api.request<ChatWithFocus>("POST", `/v1/workspaces/${encodeURIComponent(workspaceId)}/chats`, {
      ...(input.title ? { title: input.title } : {}),
      focusId: input.focusId,
    }),
};
