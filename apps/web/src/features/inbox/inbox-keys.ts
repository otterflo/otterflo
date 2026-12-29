import { isEditableTarget } from "@otterflo/ui/lib/shortcuts";
import { dialogIsOpen } from "@/features/chats/beside/keys";

/*
 * Where a key was pressed decides what it may do in the Inbox. J and K go through the items from
 * anywhere that has no use for a letter: with nothing focused, on the page, in the side panel, in the
 * left menu, and with the side panel hidden. The arrows, ↵ and Esc have a use in all of those, so they
 * are the Inbox's only on its page. In a field, the chat, a menu or a dialog no key is.
 */

export type PressedOn = "page" | "beside" | null;

export function pressedOn(target: Element | null, page: Element | null): PressedOn {
  if (isEditableTarget(target) || dialogIsOpen()) return null;
  if (!target || target === document.body || target === document.documentElement || page?.contains(target)) return "page";
  return target.closest("[data-pane], [role=dialog], [role=menu], [role=listbox]") ? null : "beside";
}

/** What ↵ presses and the arrows move in by themselves. */
const CONTROLS = "a, button, summary, [role=tab], [role=radio], [role=checkbox], [role=switch], [role=option], [role=slider], [role=treeitem]";
export const isControl = (target: Element | null): boolean => Boolean(target?.closest(CONTROLS));

/** Nobody would lose their place if the page took the cursor: nothing has it, or the menu that led here. */
export function isFree(focused: Element | null): boolean {
  return !focused || focused === document.body || Boolean(focused.closest("nav"));
}
