import { useSyncExternalStore, type RefObject } from "react";
import { isEditableTarget } from "@otterflo/ui/lib/shortcuts";

/*
 * Keys on a page that has fields of its own. `useShortcut` lets keys with ⌘ through from any field of the page,
 * so on its own ⌘S for the connection would also save it from the field for the name, and ⌘⌫ would act where it
 * deletes a word.
 */

/** Whether someone is typing in a field that isn't one of `own`'s: a key of theirs belongs to that field then. */
export function typesElsewhere(focused: Element | null, own?: Pick<Node, "contains"> | null): boolean {
  return isEditableTarget(focused) && !own?.contains(focused);
}

function onFocusMoves(changed: () => void): () => void {
  document.addEventListener("focusin", changed);
  document.addEventListener("focusout", changed);
  return () => {
    document.removeEventListener("focusin", changed);
    document.removeEventListener("focusout", changed);
  };
}

/**
 * The key of a button on a page, for `Button`'s `shortcut`: `<Button shortcut={usePageKey("mod+s", form)}>`. It is
 * there while the cursor is on the page or in one of the fields the key is for, which `own` is around (a form and
 * its Save), and gone while someone types anywhere else. The button's tooltip goes with it, so it never names a key
 * that does nothing. The page is one `<ShortcutScope page>`, and a dialog keeps its own keys: the buttons in it
 * need none of this. Without `keys` there is none.
 */
export function usePageKey(keys: string | undefined, own?: RefObject<HTMLElement | null>): string | undefined {
  const elsewhere = useSyncExternalStore(
    onFocusMoves,
    () => typesElsewhere(document.activeElement, own?.current),
    () => false,
  );
  return elsewhere ? undefined : keys;
}
