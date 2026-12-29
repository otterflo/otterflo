import { useMenuSettings } from "@/features/side-panel/ui-settings";
import { useActiveWorkspace } from "@/lib/api/use-workspace";
import type { ActivityDefinition } from "./activity";

/*
 * The left menu (./left-menu.tsx), apart from how it looks: its order, what a person can take out
 * of it, which section it marks, and what a click on one does.
 */

/** The menu's sections, in order: those at its top and those at its bottom. The app's are in ./registry.ts. */
export interface MenuOrder {
  top: readonly ActivityDefinition[];
  bottom: readonly ActivityDefinition[];
}

/** The sections a person can take out of their menu, on the Apps page. Every other one always shows. */
export const MENU_APPS = ["tasks", "design", "code"] as const;
export type MenuApp = (typeof MENU_APPS)[number];

export interface MenuApps {
  hidden: readonly MenuApp[];
  /** Null while it isn't known yet what is hidden, and on a server that doesn't keep it: then there is nothing to switch. */
  setInMenu: ((app: MenuApp, inMenu: boolean) => void) | null;
}

/**
 * The sections the person took out of their menu in this workspace, and a way to change that. It is
 * theirs alone and kept on the server, so it is the same on each of their devices. A hidden section
 * is only out of the menu: its pages, links, keys and ⌘K stay.
 */
export function useMenuApps(): MenuApps {
  const { workspace } = useActiveWorkspace();
  const { hidden, change } = useMenuSettings(workspace.id);
  return { hidden: MENU_APPS.filter((app) => hidden.includes(app)), setInMenu: change && ((app, inMenu) => change(app, !inMenu)) };
}

/**
 * The section the menu marks while `openId` is open: that one, or Apps when the person took it out
 * of the menu. A section that isn't in the menu for anyone, such as Settings, marks nothing.
 */
export function markedInMenu(openId: string | null, hidden: readonly string[]): string | null {
  return openId !== null && hidden.includes(openId) ? "apps" : openId;
}

/** What a click on a section did: it follows its link, goes to Home's own page, or hides or shows the side panel. */
export type MenuClick = "link" | "home" | "panel";

/**
 * What a click on a section does. The open one hides or shows its side panel, and without one its
 * link goes back to its first page. Home comes in two steps: with a file or a chat open the click
 * goes to Home's own page, and there it is like the others.
 */
export function menuClick({ open, sidePanel, awayFromHome }: { open: boolean; sidePanel: boolean; awayFromHome: boolean }): MenuClick {
  if (!open) return "link";
  if (awayFromHome) return "home";
  return sidePanel ? "panel" : "link";
}

/** A plain click, which stays in this tab. The others open the section in a new tab or window, the open one too. */
export function isPlainClick(event: { button: number; metaKey: boolean; ctrlKey: boolean; shiftKey: boolean; altKey: boolean }): boolean {
  return event.button === 0 && !event.metaKey && !event.ctrlKey && !event.shiftKey && !event.altKey;
}
