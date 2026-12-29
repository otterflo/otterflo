import type { QueryClient } from "@tanstack/react-query";
import type { AnyRouter } from "@tanstack/react-router";
import { filesStore } from "@/features/files/files-store";
import { queryKeys } from "@/lib/api/queries";
import type { Me } from "@/lib/api/types";
import { setStoragePerson } from "@/lib/person-storage";
import { recentChatsStore, type RecentChatsStore } from "../recent-chats";
import { column } from "./column";
import { newChatHolds, newChatUntouched } from "./new-chat";
import { NEW_CHAT, type Place } from "./place";
import { placeNow, placeShown, type HomeFacts, type RouteFacts } from "./route";

/*
 * The app around the chat, for the parts of it that aren't components: its router and loaded data,
 * who is signed in, the workspace, and what this browser remembers of their chats there.
 */

export interface App {
  router: AnyRouter;
  queryClient: QueryClient;
}

let app: App | null = null;

export function setApp(next: App): void {
  app = next;
}

export const personIn = (queryClient: QueryClient): string | null => queryClient.getQueryData<Me | null>(queryKeys.me)?.user.id ?? null;

/** Who is signed in, on any page; null for nobody. */
export const personHere = (): string | null => app && personIn(app.queryClient);

/** What the router asks about the person's workspace, while no page of it may be on screen yet. */
export function factsOf(userId: string | null, workspaceId: string | null): RouteFacts {
  if (!userId || !workspaceId) return { home: () => ({ file: false, chat: null }), untouched: () => true };
  // Before a store reads what this device keeps for the person (lib/person-storage.ts).
  setStoragePerson(userId);
  return {
    home: (): HomeFacts => ({
      file: filesStore(workspaceId).getSnapshot().tabs.active !== null || column.get().homeShows,
      chat: recentChatsStore(userId, workspaceId).getSnapshot().home,
    }),
    untouched: () => newChatUntouched(workspaceId),
  };
}

/** The chat this tab showed last. Words written in a new one and not sent make that the last one, though it has no id. */
export const lastChat = ({ recent, workspaceId }: Pick<Here, "recent" | "workspaceId">): string =>
  recent.newWasLast && newChatHolds(workspaceId) ? NEW_CHAT : (recent.here ?? NEW_CHAT);

export interface Here extends App {
  userId: string;
  workspaceId: string;
  recent: RecentChatsStore;
  /** The newest place asked for, which may still be loading. */
  place: Place;
}

/** Where the person is; null before the first page, or outside a workspace. */
export function here(): Here | null {
  const place = placeNow();
  const userId = personHere();
  const workspaceId = placeShown()?.workspace;
  if (!app || !place || !userId || !workspaceId) return null;
  return { ...app, userId, workspaceId, place, recent: recentChatsStore(userId, workspaceId) };
}
