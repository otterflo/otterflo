import { createContext, useContext } from "react";
import type { TreeState } from "@/lib/tree/tree-state";
import type { LinkPlace } from "./item-links";

/** What a chat answer's cards and chips need from where they are drawn (./chat-items.tsx makes it). */
export interface ChatItems {
  workspaceId: string;
  place: LinkPlace;
  /** Goes to a page of the app in this tab, with the router: a path such as `/w/acme/tasks/MKT-1`. */
  go: (path: string) => void;
  /**
   * The chat the answer is in, when it has one: files, designs and tables open beside it in Files
   * (`?chat=`), as the chat's own file chips open them.
   */
  chatId: string | null;
  /** Shows a folder in the Files explorer: its folders opened, the folder selected. */
  revealFolder: (nodeId: string) => void;
  /** The time "Active 4 min ago" counts from; now unless a gallery or test pins it. */
  now?: Date;
  /** The workspace's tree, when a gallery or a test gives one; else the live tree. */
  tree?: TreeState;
}

export const ChatItemsContext = createContext<ChatItems | null>(null);

/** The chat whose answers these are, for the chat panel to say (features/chats/chat-panel.tsx). */
export const ChatItemsChatContext = createContext<string | null>(null);

export function useChatItems(): ChatItems | null {
  return useContext(ChatItemsContext);
}
