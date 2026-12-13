import { createContext, useContext } from "react";
import type { TreeState } from "@/lib/tree/tree-state";
import type { ReviewFile } from "@/features/runs/to-review";
import type { Opening } from "@/shell/open-item";
import type { LinkPlace } from "./item-links";

/** What a chat answer's cards and chips need from where they are drawn (./chat-items.tsx makes it). */
export interface ChatItems {
  workspaceId: string;
  place: LinkPlace;
  /**
   * Opens an item where shell/open-item.ts says, from the activity the tab shows: a page of the
   * app with the router, a folder in Files' tree, a chat in Files' chat column.
   */
  open: (opening: Opening) => void;
  /**
   * The chat the answer is in, when it has one: files, designs and tables open beside it in Files
   * (`?chat=`), as the chat's own file chips open them.
   */
  chatId: string | null;
  /** The time "Active 4 min ago" counts from; now unless a gallery or test pins it. */
  now?: Date;
  /** The workspace's tree, when a gallery or a test gives one; else the live tree. */
  tree?: TreeState;
  /** What waits for the reader's Keep or Rewind, when a gallery gives it; else To review's (features/runs/use-review.ts). */
  review?: readonly ReviewFile[];
}

export const ChatItemsContext = createContext<ChatItems | null>(null);

/** The chat whose answers these are, for the chat panel to say (features/chats/chat-panel.tsx). */
export const ChatItemsChatContext = createContext<string | null>(null);

export function useChatItems(): ChatItems | null {
  return useContext(ChatItemsContext);
}
