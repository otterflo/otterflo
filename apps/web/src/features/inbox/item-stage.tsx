import { useEffect, useLayoutEffect, useRef, type MouseEvent, type ReactNode, type RefObject } from "react";
import { ShortcutScope, useKbdPlatform } from "@otterflo/ui/components/kbd";
import { isFree } from "./inbox-keys";
import { focusItemPage, ITEM_PAGE, openItemClock } from "./open-item";
import { answersUnread, clickedUnread } from "./rows";

/**
 * Where an item stands open, with its answers: the Inbox's page, or a card's page of its own. No key and
 * no click answers it before there was time to read it (./open-item.ts).
 */
export function ItemStage({ ref, label, children }: { ref: RefObject<HTMLDivElement | null>; label: string; children: ReactNode }) {
  const platform = useKbdPlatform();
  useEffect(() => {
    // Ahead of the item's own buttons, which listen on the page.
    const guard = (event: KeyboardEvent) => {
      const target = event.target instanceof Element ? event.target : null;
      const here = !target || target === document.body || target === document.documentElement || ref.current?.contains(target);
      if (!here || !answersUnread(event, openItemClock.since(performance.now()), platform)) return;
      event.preventDefault();
      event.stopPropagation();
    };
    document.addEventListener("keydown", guard, true);
    return () => document.removeEventListener("keydown", guard, true);
  }, [platform, ref]);
  const onClickCapture = (event: MouseEvent<HTMLElement>) => {
    if (!(event.target as Element).closest('[data-slot="button"]')) return;
    const since = openItemClock.since(performance.now());
    // A key that presses a button counts no clicks. While another item is on its way, it presses nothing either.
    if (since !== Number.POSITIVE_INFINITY && !clickedUnread(event.nativeEvent, since)) return;
    event.preventDefault();
    event.stopPropagation();
  };
  return (
    <ShortcutScope ref={ref} {...{ [ITEM_PAGE]: "" }} role="region" aria-label={label} onClickCapture={onClickCapture} className="flex min-h-0 min-w-0 flex-1 flex-col bg-background">
      {/* J and K leave the cursor where it is, so what they came to is said. */}
      <p role="status" className="sr-only">
        {label}
      </p>
      {children}
    </ShortcutScope>
  );
}

/**
 * This item is on the page from now on. The cursor comes to it, unless it opened by itself while the
 * person had theirs somewhere. The answer says whether it did open by itself.
 */
export function useShown(key: string | null, goesOut: boolean): RefObject<boolean> {
  const byItself = useRef(false);
  useLayoutEffect(() => {
    const picked = openItemClock.show(key, performance.now(), goesOut);
    byItself.current = !picked;
    if (key && (picked || isFree(document.activeElement))) focusItemPage();
  }, [key, goesOut]);
  return byItself;
}
