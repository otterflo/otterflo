import { useEffect, useState } from "react";

/**
 * Whether a menu of the workspace row is open. A shortcut that does something closes it: the menus
 * say some of them themselves (⌘, and ⌃2, ⌘/), and what those open would lie under the menu.
 */
export function useRowMenu() {
  const [open, setOpen] = useState(false);
  useEffect(() => {
    if (!open) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (!event.metaKey && !event.ctrlKey) return;
      // Asked once every listener had the key: whoever did something with it has prevented its default.
      setTimeout(() => event.defaultPrevented && setOpen(false));
    };
    window.addEventListener("keydown", onKeyDown, { capture: true });
    return () => window.removeEventListener("keydown", onKeyDown, { capture: true });
  }, [open]);
  return { open, onOpenChange: setOpen };
}
