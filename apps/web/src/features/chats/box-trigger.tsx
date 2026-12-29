import { useLayoutEffect, useRef, useState, type CSSProperties, type RefObject } from "react";
import { ArrowDown01Icon, HugeiconsIcon } from "@otterflo/ui/lib/icons";

/**
 * A part of the message box's row that opens a menu: quiet words and a small chevron, on a ground of
 * its own only under the pointer, with the keyboard's focus, and while its menu is open. By touch it takes 40 high.
 */
export const boxTrigger =
  "relative flex h-8 shrink-0 items-center rounded-full pointer-coarse:after:absolute pointer-coarse:after:inset-x-0 pointer-coarse:after:-inset-y-1 text-sm text-muted-foreground transition-colors outline-none select-none hover:bg-accent hover:text-foreground focus-visible:bg-accent focus-visible:text-foreground disabled:pointer-events-none disabled:opacity-50 aria-expanded:bg-accent aria-expanded:text-foreground";

/** What stays free between a menu, the part that opens it, and the window's edge. */
const MENU_GAP = 12;

/** The longest menu of the box, the models'. */
const LONGEST = 480;

export interface MenuPlace {
  side: "top" | "bottom";
  maxHeight: number;
}

/**
 * Where a menu of the box opens, from where its button is in a window `height` high: over the row, where
 * the box is at the bottom of a chat, and under it where the longest one has no room above and more
 * below, as on Home. Short or long, they all go the same way. A menu may be `most` high, or as high as
 * the room there: one too high for it would open beside its button instead, over the words.
 */
export function menuPlace({ top, bottom }: { top: number; bottom: number }, height: number, most = LONGEST): MenuPlace {
  const [over, under] = [top - MENU_GAP, height - bottom - MENU_GAP];
  const side = over >= LONGEST || over >= under ? "top" : "bottom";
  return { side, maxHeight: Math.min(most, side === "top" ? over : under) };
}

/** `menuPlace` for a menu while it is `open`: `trigger` goes on its button, `side` and `style` on the menu. */
export function useMenuPlace(open: boolean, most = LONGEST): { trigger: RefObject<HTMLButtonElement | null>; side: MenuPlace["side"]; style: CSSProperties } {
  const trigger = useRef<HTMLButtonElement>(null);
  const [{ side, maxHeight }, setPlace] = useState<MenuPlace>({ side: "top", maxHeight: most });
  useLayoutEffect(() => {
    if (open && trigger.current) setPlace(menuPlace(trigger.current.getBoundingClientRect(), window.innerHeight, most));
  }, [open, most]);
  return { trigger, side, style: { maxHeight } };
}

export function BoxChevron({ className = "" }: { className?: string }) {
  return <HugeiconsIcon icon={ArrowDown01Icon} strokeWidth={1.75} aria-hidden className={`size-3 shrink-0 text-muted-foreground ${className}`} />;
}
