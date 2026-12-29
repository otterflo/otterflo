import type { QueryClient } from "@tanstack/react-query";
import { redirect, type AnyRouter } from "@tanstack/react-router";
import type { WorkspaceGate } from "@/features/workspaces/gate";
import type { Chat } from "@/lib/api/types";
import { at } from "@/lib/links";
import { chatsListQuery } from "../api";
import { newChatTextWaits } from "../new-chat-text";
import { recentChatsStore } from "../recent-chats";
import { factsOf, personIn, setApp } from "./app";
import { newChatHolds } from "./new-chat";
import { roomBeside } from "./panes";
import { addressOf, chatIn, NEW_CHAT, placeOf } from "./place";
import { remember } from "./remember";
import { addressAt, arrivalOf, followRouter, isGoingBack, placeShown, type Arrival } from "./route";

/*
 * Arriving in a section with the chat that belongs beside it: the rules of ./route.ts, asked with
 * what this browser remembers. The shell's route runs it before a page is drawn (router.tsx), so the
 * page never shows without its chat first, and Back leads to where you came from. It also runs
 * while the mouse is over a link: it reads, and never writes.
 */

/** How the chat in an address got there; kept with the entry in the browser's history. */
declare module "@tanstack/react-router" {
  interface HistoryState {
    /** The chat came beside the page by itself: nobody opened it, so it doesn't count as used. */
    cameByItself?: boolean;
  }
}

/** Lets links and arrivals know the chat beside the page. Called once, with the app's router. */
export function followChats(router: AnyRouter, queryClient: QueryClient): void {
  setApp({ router, queryClient });
  const facts = () => factsOf(personIn(queryClient), addressOf(router.state.matches).workspace);
  followRouter(router, { home: () => facts().home(), untouched: () => facts().untouched(), resolved: remember });
}

/** What the address of a page in the shell has to become; null when it is right. */
export function arrival(queryClient: QueryClient, workspaceId: string, location: { pathname: string; search: unknown }): Arrival {
  const userId = personIn(queryClient);
  const found = addressAt(location);
  if (!userId || !found) return null;
  const address = { ...found, workspace: workspaceId };
  const { home } = factsOf(userId, workspaceId);
  const recent = recentChatsStore(userId, workspaceId);
  const right = arrivalOf(
    {
      from: placeShown(),
      to: placeOf(address, address.path === "/" && home().file),
      bare: address.path === "/" || address.path === "/chats",
      back: isGoingBack(),
      ask: Boolean(address.search.ask),
    },
    {
      closed: () => recent.getSnapshot().closed,
      room: roomBeside,
      // Words written in a new chat and not sent are what they had last.
      last: () => (recent.newWasLast && newChatHolds(workspaceId) ? NEW_CHAT : recent.comesByItself()),
      home,
      wordsWaiting: newChatTextWaits,
    },
  );
  // `?chat=nonsense` names no chat: it goes out of the address, so no page reads one there.
  const nonsense = "chat" in address.search && chatIn(address.search.chat) === null;
  return right ?? (nonsense ? { chat: null } : null);
}

/** The shell route's `beforeLoad`: the same address with the chat it should have. */
export function arriveWithChat(
  { queryClient, gate }: { queryClient: QueryClient; gate: WorkspaceGate },
  location: { pathname: string; search: unknown },
): void {
  if (gate.kind !== "member") return;
  const found = arrival(queryClient, gate.workspaceId, location);
  if (!found) return;
  if ("open" in found) {
    const listed = queryClient.getQueryData<Chat[]>(chatsListQuery(gate.workspaceId).queryKey)?.find((chat) => chat.id === found.open);
    throw redirect({ ...at.chat({ id: found.open, title: listed?.title }), replace: true } as never);
  }
  throw redirect({
    to: ".",
    search: (previous: Record<string, unknown>) => ({ ...previous, chat: found.chat ?? undefined }),
    hash: true,
    state: { cameByItself: found.chat !== null },
    replace: true,
  } as never);
}
