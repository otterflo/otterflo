import { useCallback, useEffect } from "react";
import { useIsMobile } from "@otterflo/ui/hooks/use-mobile";
import { matchesShortcut } from "@otterflo/ui/lib/shortcuts";
import { isBoolean, readStored, useStoredState } from "@/lib/local-storage";

const KEY = "otterflo.shell.side-panel";

/** Whether it is open as the device keeps it now, for code outside a component. */
export const sidePanelOpenNow = (): boolean => readStored(KEY, true, isBoolean);

/**
 * Whether the side panel is open: one choice for every section, kept on this device. A section
 * without a side panel has nothing to hide or show, so there the choice stays as it was: otherwise
 * ⌘B would seem to do nothing, and the next section would open without its panel.
 */
export function useSidePanelOpen(hasPanel: boolean): { open: boolean; set: (open: boolean) => void; toggle: () => void } {
  const [open, keep] = useStoredState(KEY, true, isBoolean);
  const set = useCallback(
    (next: boolean) => {
      if (hasPanel) keep(next);
    },
    [hasPanel, keep],
  );
  const toggle = useCallback(() => {
    if (hasPanel) keep((previous) => !previous);
  }, [hasPanel, keep]);
  return { open, set, toggle };
}

/**
 * ⌘B in a window under 768px, or one zoomed in that far. There the sidebar parts keep the key for a
 * sheet, which the frame doesn't have: its side panel is the same at every width. `toggle` is the
 * frame's, which lays the panel over a page without room for it (features/chats/beside/panel-room.ts).
 */
export function useNarrowWindowKey(toggle: () => void): void {
  const narrow = useIsMobile();
  useEffect(() => {
    if (!narrow) return;
    // Prevented already: where the person types, it makes the words bold.
    const onKeyDown = (event: KeyboardEvent) => {
      if (!event.defaultPrevented && matchesShortcut(event, "mod+b")) toggle();
    };
    // On the document, which hears it before the sidebar parts on the window prevent it.
    document.addEventListener("keydown", onKeyDown);
    return () => document.removeEventListener("keydown", onKeyDown);
  }, [narrow, toggle]);
}
