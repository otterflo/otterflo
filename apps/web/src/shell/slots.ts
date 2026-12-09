import { createContext, useContext, type ComponentType, type ReactNode } from "react";

/** The file open in the editor, as the chat panel sees it. */
export interface ChatPanelFile {
  nodeId: string;
  name: string;
  /** Workspace path, such as `/Marketing/plan.md`. */
  path: string;
  version: number | null;
  /**
   * The part of the file in view, when there is one: a design's selected layer ("Headline"). The
   * chip reads "Social posts › Headline".
   */
  detail?: string | null;
}

/** What the files workbench (W04) passes to the chat panel. */
export interface ChatPanelProps {
  workspaceId: string;
  /** The file in view in the editor, to offer as context; null when none is open. */
  activeFile: ChatPanelFile | null;
  /** Opens a file in the editor, for example from a message, a tool step or an attachment. */
  openFile: (nodeId: string) => void;
  /** The chat to show, from the URL (`?chat=`); null for a new chat. */
  chatId: string | null;
  /** Shows another chat, or a new one with null, and updates the URL. */
  setChatId: (chatId: string | null) => void;
  /** The open chats' tabs, in place of the chat's title in its header (features/chats/chat-tab-strip.tsx). */
  tabs?: ReactNode;
  /** The chat was deleted: close it (its tab), instead of showing a New chat. */
  onChatGone?: (chatId: string) => void;
  /** A message was sent in the chat: its preview tab sticks. */
  onSent?: (chatId: string) => void;
}

/** Parts of a screen that another feature fills in. The registry (`shell/registry.ts`) sets them. */
export interface ShellSlots {
  /** The chat column in the files workbench: chats, runs and approval cards. */
  chatPanel: ComponentType<ChatPanelProps>;
  /**
   * Dialogs and keys a feature keeps on every signed-in screen, such as the task composer and its
   * C key. The app frame renders each once, inside the workspace's providers.
   */
  overlays: readonly ComponentType[];
  /**
   * Columns a feature shows at the right of the shell's main view while they have something to
   * say, such as onboarding's first result (W61). Each renders null otherwise.
   */
  asides?: readonly ComponentType[];
  /**
   * The window's own buttons (minimize, maximize, close) in the Otterflo app on Windows and Linux,
   * once it draws them itself: the shell puts them at the right end of the rightmost pane's top
   * row (./window-chrome.tsx, `WindowControlsSlot`). Left out, the system's title bar has them.
   */
  windowControls?: ComponentType;
  /**
   * The workspace's own items in the workspace menu (the footer row, or the activity
   * bar's square), after its settings: Refresh files, Close all folders, Layout.
   */
  workspaceMenuItems?: ComponentType;
}

export const ShellSlotsContext = createContext<ShellSlots | null>(null);

/** A slot's component, as the registry set it. */
export function useShellSlot<K extends keyof ShellSlots>(name: K): ShellSlots[K] {
  const slots = useContext(ShellSlotsContext);
  if (!slots) throw new Error("useShellSlot must be used inside the app shell.");
  return slots[name];
}
