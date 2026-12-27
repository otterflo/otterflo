import { useLayoutEffect, useRef, type MouseEvent as ReactMouseEvent, type RefObject } from "react";
import { clickedUnread } from "@/features/inbox/rows";
import { cardsStanding, type CardsStanding } from "./keys";

/*
 * Clicks on the cards that wait in a chat or a task. The cards stand one under the other at its
 * end, so one that comes, or goes once it is answered, puts another under the pointer. A click
 * already on its way would answer that one, unread.
 */

/**
 * Whether a click on a card's button was meant for what stood there before: the second half of a
 * double click, and, on a card that goes out through an app (`data-goes-out`), any click within a
 * second of a card coming or going (`since`). Nobody gets an email back.
 */
export function strayClick(click: Pick<MouseEvent, "detail" | "timeStamp">, target: Element, since: number): boolean {
  const card = target.closest('[data-slot="button"]')?.closest("[data-approval-card]");
  return card ? clickedUnread(click, card.hasAttribute("data-goes-out") ? since : null) : false;
}

/** For the element around the cards: keeps stray clicks off them, and says since when the same ones wait (their keys ask too, ./keys.ts). */
export function useWaitingCards(waiting: ReadonlyArray<{ id: string }>): {
  standing: RefObject<CardsStanding>;
  onClickCapture: (event: ReactMouseEvent<HTMLElement>) => void;
} {
  const ids = waiting.map((approval) => approval.id).join(" ");
  const standing = useRef<CardsStanding>({ ids: "", since: 0 });
  useLayoutEffect(() => {
    standing.current = cardsStanding(standing.current, ids, performance.now());
  }, [ids]);
  const onClickCapture = (event: ReactMouseEvent<HTMLElement>) => {
    if (!strayClick(event.nativeEvent, event.target as Element, standing.current.since)) return;
    event.preventDefault();
    event.stopPropagation();
  };
  return { standing, onClickCapture };
}
