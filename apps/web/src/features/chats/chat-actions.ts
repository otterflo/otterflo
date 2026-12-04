import type { QueryClient } from "@tanstack/react-query";
import { toast } from "@otterflo/ui/components/sonner";
import { queryKeys } from "@/lib/api/queries";
import type { Chat } from "@/lib/api/types";
import { chatsApi } from "./api";

/*
 * Pin, archive and delete (contracts/product-api.md, "Pin, archive and delete"): what a chat's
 * menu offers, how the lists group pinned chats, and the actions themselves, with the app's
 * endpoints and toasts by default and fakes in tests. Pinning and archiving are the person's own;
 * deleting is for everyone, by the chat's creator or an owner or admin.
 */

export type ChatAction = "pin" | "unpin" | "archive" | "unarchive" | "delete";

/** A chat's name in menus, toasts and the delete dialog. */
export const chatName = (chat: Pick<Chat, "title">): string => chat.title?.trim() || "New chat";

/**
 * What a chat's menu offers, in order: Pin or Unpin and Archive, or Unarchive for an archived
 * chat; Delete only for whoever may delete it.
 */
export function chatActions(chat: Pick<Chat, "pinned" | "archived" | "canDelete">): ChatAction[] {
  const actions: ChatAction[] = chat.archived ? ["unarchive"] : [chat.pinned ? "unpin" : "pin", "archive"];
  if (chat.canDelete) actions.push("delete");
  return actions;
}

/** The lists' groups: pinned chats first, in the order the API sent them (newest pin first), then the rest. */
export function groupChats<T extends Pick<Chat, "pinned">>(chats: readonly T[]): { pinned: T[]; rest: T[] } {
  return { pinned: chats.filter((chat) => chat.pinned), rest: chats.filter((chat) => !chat.pinned) };
}

export interface ChatGroup<T> {
  id: "pinned" | "shared" | "own";
  /** Null when the person's own chats are all there is: they need no heading. */
  label: string | null;
  chats: T[];
}

/**
 * The Chats side panel's groups: Pinned first, then chats others shared with the person, then
 * their own (W08). Each group is in the order the API sent; empty groups are left out, and the
 * person's own chats alone have no heading, as before pins.
 */
export function chatGroups<T extends Pick<Chat, "pinned" | "access">>(chats: readonly T[]): Array<ChatGroup<T>> {
  const { pinned, rest } = groupChats(chats);
  const shared = rest.filter((chat) => chat.access && chat.access !== "owner");
  const own = rest.filter((chat) => !chat.access || chat.access === "owner");
  const groups: Array<ChatGroup<T>> = [
    { id: "pinned", label: "Pinned", chats: pinned },
    { id: "shared", label: "Shared with you", chats: shared },
    { id: "own", label: "Your chats", chats: own },
  ];
  const shown = groups.filter((group) => group.chats.length > 0);
  return shown.length === 1 && shown[0]!.id === "own" ? [{ ...shown[0]!, label: null }] : shown;
}

/** Most recently active first, whatever was pinned: "Recent chats". */
export function byActivity<T extends Pick<Chat, "updatedAt">>(chats: readonly T[]): T[] {
  return [...chats].sort((a, b) => Date.parse(b.updatedAt) - Date.parse(a.updatedAt));
}

/** What the delete dialog says. */
export function deleteChatText(chat: Pick<Chat, "title" | "activeRun">): { title: string; description: string } {
  const running = chat.activeRun ? " The agent working in it stops first." : "";
  return {
    title: `Delete ${chatName(chat)}?`,
    description: `It's deleted for everyone it's shared with. This can't be undone.${running}`,
  };
}

export interface ChatActionsContext {
  workspaceId: string;
  queryClient: QueryClient;
  /** Default: the app's chat endpoints; tests pass fakes. */
  api?: Pick<typeof chatsApi, "pinChat" | "unpinChat" | "archiveChat" | "unarchiveChat" | "deleteChat">;
  /** Default: the app's toasts. */
  notify?: Pick<typeof toast, "success" | "error">;
}

const errorText = (error: unknown) => (error instanceof Error && error.message ? error.message : "Try again.");

/** The chat as the API answered, in its own cache, and every list of the workspace read again. */
function refresh(context: ChatActionsContext, chat: Chat | null, chatId: string): void {
  if (chat) context.queryClient.setQueryData<Chat>(queryKeys.chat(chatId), (current) => (current ? { ...current, ...chat } : chat));
  void context.queryClient.invalidateQueries({ queryKey: queryKeys.chats(context.workspaceId) });
  void context.queryClient.invalidateQueries({ queryKey: queryKeys.chat(chatId), exact: true });
}

async function change(
  context: ChatActionsContext,
  chat: Chat,
  call: (chatId: string) => Promise<Chat>,
  failed: string,
): Promise<Chat | null> {
  const notify = context.notify ?? toast;
  try {
    const changed = await call(chat.id);
    refresh(context, changed, chat.id);
    return changed;
  } catch (error) {
    // Past 20 pins the API says so ("Unpin one to pin this one"), as other refusals do.
    notify.error(failed, { description: errorText(error) });
    refresh(context, null, chat.id);
    return null;
  }
}

/** Pins the chat for the person. */
export function pinChat(context: ChatActionsContext, chat: Chat): Promise<Chat | null> {
  const api = context.api ?? chatsApi;
  return change(context, chat, (id) => api.pinChat(id), "Couldn't pin the chat");
}

export function unpinChat(context: ChatActionsContext, chat: Chat): Promise<Chat | null> {
  const api = context.api ?? chatsApi;
  return change(context, chat, (id) => api.unpinChat(id), "Couldn't unpin the chat");
}

/** Brings an archived chat back to the person's lists. */
export function unarchiveChat(context: ChatActionsContext, chat: Chat): Promise<Chat | null> {
  const api = context.api ?? chatsApi;
  return change(context, chat, (id) => api.unarchiveChat(id), "Couldn't unarchive the chat");
}

/** Archives the chat for the person, with Undo in the toast that says so. */
export async function archiveChat(context: ChatActionsContext, chat: Chat): Promise<Chat | null> {
  const api = context.api ?? chatsApi;
  const notify = context.notify ?? toast;
  const archived = await change(context, chat, (id) => api.archiveChat(id), "Couldn't archive the chat");
  if (archived) {
    notify.success(`Archived ${chatName(chat)}`, {
      action: { label: "Undo", onClick: () => void unarchiveChat(context, chat) },
    });
  }
  return archived;
}

/**
 * Deletes the chat for everyone. `leave` runs first when it succeeds (a page showing the chat goes
 * to a new chat), then the chat's own queries go, so nothing asks for it again. Throws what the API
 * answered, for the dialog to show.
 */
export async function deleteChat(context: ChatActionsContext, chat: Chat, leave?: (chatId: string) => unknown): Promise<void> {
  const api = context.api ?? chatsApi;
  const notify = context.notify ?? toast;
  await api.deleteChat(chat.id);
  await leave?.(chat.id);
  void context.queryClient.cancelQueries({ queryKey: queryKeys.chat(chat.id) });
  context.queryClient.removeQueries({ queryKey: queryKeys.chat(chat.id) });
  context.queryClient.setQueriesData<Chat[]>({ queryKey: queryKeys.chats(context.workspaceId) }, (chats) =>
    Array.isArray(chats) ? chats.filter((item) => item.id !== chat.id) : chats,
  );
  void context.queryClient.invalidateQueries({ queryKey: queryKeys.chats(context.workspaceId) });
  notify.success(`Deleted ${chatName(chat)}`);
}
