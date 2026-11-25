import { useNavigate, useRouter } from "@tanstack/react-router";
import { useEffect } from "react";
import { matchesShortcut } from "@otterflo/ui/lib/shortcuts";
import { at, workspaceRelativePath } from "@/lib/links";
import { SEARCH_HOTKEY, SEARCH_INPUT_ID } from "./search-state";

/** A dialog, a menu or the palette is open: keys belong to it. */
function somethingOpen(): boolean {
  return Boolean(document.querySelector('[data-shortcut-scope="modal"][data-open], [role="dialog"], [role="menu"]'));
}

/**
 * ⌘⇧F, Search from anywhere (W45's key bar): on every signed-in screen (the shell's `overlays`
 * slot), it opens Search, or puts the cursor back in its box when Search is open. It works while
 * typing elsewhere, like other ⌘ keys.
 */
export function SearchHotkey() {
  const navigate = useNavigate();
  const router = useRouter();
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.defaultPrevented || event.repeat || event.isComposing) return;
      if (!matchesShortcut(event, SEARCH_HOTKEY) || somethingOpen()) return;
      event.preventDefault();
      if (workspaceRelativePath(router.state.location.pathname) === "/search") {
        const input = document.getElementById(SEARCH_INPUT_ID);
        if (input instanceof HTMLInputElement) {
          input.focus();
          input.select();
        }
        return;
      }
      void navigate(at.search());
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [navigate, router]);
  return null;
}
