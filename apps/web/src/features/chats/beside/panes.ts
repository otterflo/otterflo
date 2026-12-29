import { sidePanelOpenNow } from "@/shell/side-panel-open";
import { sidePanelWidthNow } from "@/shell/side-panel-width";
import { LEFT_MENU_WIDTH } from "@/shell/window-chrome";

/*
 * Who gets how much room: the left menu, the side panel, the chat and the page. The chat is 400
 * wide to start with and the page keeps at least 420 beside it. When that doesn't fit, the chat
 * gives way down to 320, then the side panel steps aside, and in a narrow window one shows at a
 * time. The sizes themselves are CSS (./chat-beside.tsx); this only says what is on screen.
 */

export const CHAT_WIDTH = { default: 400, min: 320, max: 720 } as const;

/** The least the page gets beside a chat: as drawn, and once the person gave the chat a width of their own. */
export const PAGE_WIDTH = { min: 420, byHand: 360 } as const;

/** From this width everything fits: the left menu, the side panel, the chat and the page. */
export const ALL_FIT_WIDTH = 1160;

export const clampChatWidth = (width: number): number => Math.round(Math.min(CHAT_WIDTH.max, Math.max(CHAT_WIDTH.min, width)));

export interface PanesInput {
  /** The window's width. */
  width: number;
  /** The person wants the side panel open. */
  panelOpen: boolean;
  panelWidth: number;
  /** The width the person gave the chat. */
  chatWidth: number;
  chat: boolean;
  page: boolean;
}

export interface Panes {
  /** The side panel has its place. False when it is closed, or stepped aside. */
  panel: boolean;
  /** It would show, but there is no room for it: ⌘B lays it over the page. */
  aside: boolean;
  chat: boolean;
  /** False when the chat has the whole width: alone, or in a window too narrow for both. */
  page: boolean;
  /** A page is there but the chat covers it. */
  covered: boolean;
}

export function panes({ width, panelOpen, panelWidth, chatWidth, chat, page }: PanesInput): Panes {
  if (!chat || !page) {
    // One thing beside the side panel keeps the least a page gets.
    const fits = panelOpen && width >= LEFT_MENU_WIDTH + panelWidth + PAGE_WIDTH.byHand;
    return { panel: fits, aside: panelOpen && !fits, chat, page, covered: false };
  }
  // The chat shrinks before the panel goes, however wide the person made it.
  const panel = panelOpen && width >= LEFT_MENU_WIDTH + panelWidth + CHAT_WIDTH.min + pageLeast(chatWidth);
  const both = width >= LEFT_MENU_WIDTH + CHAT_WIDTH.min + PAGE_WIDTH.byHand;
  return { panel, aside: panelOpen && !panel, chat: true, page: both, covered: !both };
}

/** The least the page gets beside a chat this wide: less once the person dragged the chat to a width of their own. */
export const pageLeast = (chatWidth: number): number => (chatWidth === CHAT_WIDTH.default ? PAGE_WIDTH.min : PAGE_WIDTH.byHand);

/** The window as it is now, with the side panel as the shell keeps it (shell/app-frame.tsx). */
export function frameNow(): Pick<PanesInput, "width" | "panelOpen" | "panelWidth"> {
  return {
    width: globalThis.innerWidth ?? 1440,
    panelOpen: sidePanelOpenNow(),
    panelWidth: sidePanelWidthNow(),
  };
}

/** Whether a chat may come beside a page by itself: everything fits, and the side panel can stay. */
export function roomBeside(frame = frameNow()): boolean {
  return frame.width >= ALL_FIT_WIDTH && !panes({ ...frame, chatWidth: CHAT_WIDTH.default, chat: true, page: true }).aside;
}
