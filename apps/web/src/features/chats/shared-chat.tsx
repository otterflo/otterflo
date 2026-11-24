import { createContext, useContext } from "react";

/*
 * What a chat's parts need to know about the chat as a whole (W28 to W36): whether it is shared,
 * so people's messages and runs show who wrote them; who created it, for "Shared by Priya" and
 * whom to ask; and the person reading. The chat panel provides it; a run or message outside a
 * chat (a session panel, a test) reads the private-chat default.
 */

export interface ChatPerson {
  userId: string;
  name: string;
}

export interface SharedChatView {
  /** Shared with anyone, or shared with the reader: people's names and avatars show. */
  shared: boolean;
  /** The person reading. */
  viewerId: string;
  /** Who started the chat, once known. */
  creator: ChatPerson | null;
}

export const SharedChatContext = createContext<SharedChatView>({ shared: false, viewerId: "", creator: null });

export function useSharedChat(): SharedChatView {
  return useContext(SharedChatContext);
}
