import { useEffect } from "react";
import { composing } from "@otterflo/ui/lib/composing";
import { matchesShortcut } from "@otterflo/ui/lib/shortcuts";
import { useCommandPalette } from "@/shell/command-palette-state";
import { SEARCH_HOTKEY } from "./search-state";

/** A dialog, a menu or the palette is open: keys belong to it. */
function somethingOpen(): boolean {
  return Boolean(document.querySelector('[data-shortcut-scope="modal"][data-open], [role="dialog"], [role="menu"]'));
}

/**
 * ⌘⇧F, Search from anywhere (W45's key bar): on every signed-in screen (the shell's `overlays`
 * slot), it opens the ⌘K palette to search, with the preview on in a wide window. It works while
 * typing elsewhere, like other ⌘ keys.
 */
export function SearchHotkey() {
  const palette = useCommandPalette();
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.defaultPrevented || event.repeat || composing(event)) return;
      if (!matchesShortcut(event, SEARCH_HOTKEY) || somethingOpen()) return;
      event.preventDefault();
      palette.open("", { search: true });
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [palette]);
  return null;
}
