import { createContext } from "react";

/*
 * Links into the app in Markdown people and agents write (task comments, descriptions, answers):
 * a link to one of the workspace's items opens in this tab, where it opens from the activity the
 * tab shows (shell/app-links.tsx gives this inside a workspace, from shell/open-item.ts). Any
 * other link, and every link outside a workspace, opens in a new tab as before. Its own module, so
 * the shell can give it without loading the renderer.
 */

export interface AppLinks {
  /** Whether a link is one of this workspace's items. */
  opens: (href: string) => boolean;
  /** Opens it, in this tab. */
  open: (href: string) => void;
}

export const AppLinksContext = createContext<AppLinks | null>(null);

/**
 * Whether a click opens the link here: a plain main-button click. ⌘ or Ctrl (a new tab), Shift (a
 * new window), Alt (download) and other buttons are the browser's.
 */
export function isPlainClick(event: { button: number; metaKey: boolean; ctrlKey: boolean; shiftKey: boolean; altKey: boolean; defaultPrevented: boolean }): boolean {
  return event.button === 0 && !event.defaultPrevented && !event.metaKey && !event.ctrlKey && !event.shiftKey && !event.altKey;
}
