import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { Button } from "@otterflo/ui/components/button";
import { ArrowDown02Icon, ArrowUp02Icon, HugeiconsIcon } from "@otterflo/ui/lib/icons";
import { cn } from "@otterflo/ui/lib/utils";
import { firstInView, outOfSight, staysAtEnd, whoWrote, type Newest } from "./scroll-place";
import { MessagesLoading } from "./thread-states";

// The composer and reading column share their gutters when a file or a session changes the pane width.
const GUTTERS = "px-[clamp(12px,5%,24px)]";

/** A card stops this far under the top, clear of the line that says what the agent does. */
const UNDER_HEAD = 48;

/** A card that waits for the reader, and the card in it, which takes the focus. One that was settled elsewhere is a line by now. */
const CARD = "[data-approval-card]";
const WAITS = `[data-waits-for-you]:has(${CARD})`;

/**
 * What doesn't show where someone reads: what stands at the top as the rest scrolls, and the lines
 * between messages. "Load earlier" goes once it is used, and so does the day over the first message when
 * the ones before it are from that day too.
 */
const movesByItself = (element: Element) => element.matches("[data-slot=day-line]") || getComputedStyle(element).position === "sticky";

interface Waits {
  side: "above" | "below";
  /** The card's question. */
  asks: string;
}

/**
 * The history, which scrolls on its own. It stays at the newest message while the person is there, and
 * keeps the line they read in its place while they are anywhere else. What they would miss there says so
 * over the message box: a card that waits for them, and messages that came since.
 */
export function MessageScroller({
  chatId,
  newest,
  loading = false,
  children,
}: {
  chatId: string | null;
  newest: Newest | null;
  /** Its first messages are on their way. */
  loading?: boolean;
  children: ReactNode;
}) {
  const scroller = useRef<HTMLDivElement>(null);
  const content = useRef<HTMLDivElement>(null);
  const staying = useRef(true);
  /** Where it was put last: anywhere else, the person went there. */
  const placed = useRef(0);
  /** What they read, from the message down, and how far under the top each part stands. */
  const reading = useRef<{ element: Element; top: number }[]>([]);
  const [waits, setWaits] = useState<Waits | null>(null);
  const [fresh, setFresh] = useState(false);

  const put = (top: number) => {
    const element = scroller.current;
    if (!element) return;
    element.scrollTop = top;
    placed.current = element.scrollTop;
  };
  const toEnd = () => {
    staying.current = true;
    reading.current = [];
    setFresh(false);
    put(scroller.current?.scrollHeight ?? 0);
  };

  /** The first card out of sight that waits for the reader. */
  const cardAway = () => {
    const view = scroller.current?.getBoundingClientRect();
    const cards = [...(content.current?.querySelectorAll<HTMLElement>(WAITS) ?? [])];
    const away = view ? outOfSight(view, cards.map((card) => card.getBoundingClientRect())) : null;
    return away && view ? { card: cards[away.index]!, side: away.side, view } : null;
  };
  const sayWaits = () => {
    const away = cardAway();
    const asks = away?.card.querySelector(CARD)?.getAttribute("aria-label") ?? "";
    setWaits((before) => (away ? (before?.side === away.side && before.asks === asks ? before : { side: away.side, asks }) : null));
  };

  // The history, or its room, has another size: more was written, something loaded or opened.
  const onSize = () => {
    const element = scroller.current;
    // Not on screen: it has no place to keep.
    if (!element?.clientHeight) return;
    if (staying.current) put(element.scrollHeight);
    else {
      const top = element.getBoundingClientRect().top;
      const line = reading.current.findLast((part) => part.element.isConnected);
      const moved = line ? line.element.getBoundingClientRect().top - top - line.top : 0;
      if (Math.abs(moved) >= 1) put(element.scrollTop + moved);
    }
    sayWaits();
  };

  const onScroll = () => {
    const element = scroller.current;
    if (!element?.clientHeight) return;
    const by = element.scrollTop - placed.current;
    staying.current = staysAtEnd(staying.current, by, element);
    // Less than a pixel adds up until it counts.
    if (Math.abs(by) >= 1) placed.current = element.scrollTop;
    if (staying.current) {
      reading.current = [];
      setFresh(false);
    } else if (content.current) {
      const top = element.getBoundingClientRect().top;
      reading.current = firstInView<Element>(content.current, top, movesByItself).map((part) => ({ element: part, top: part.getBoundingClientRect().top - top }));
    }
    sayWaits();
  };

  useLayoutEffect(toEnd, [chatId]);
  useEffect(() => {
    const observer = new ResizeObserver(onSize);
    for (const element of [scroller.current, content.current]) if (element) observer.observe(element);
    return () => observer.disconnect();
  }, []);

  const before = useRef({ chatId, newest });
  useLayoutEffect(() => {
    const who = before.current.chatId === chatId ? whoWrote(before.current.newest, newest) : null;
    before.current = { chatId, newest };
    if (who === "own") toEnd();
    else if (who === "other" && !staying.current) setFresh(true);
  }, [chatId, newest?.id, newest?.at]);

  const toCard = () => {
    const away = cardAway();
    if (!away || !scroller.current) return;
    put(scroller.current.scrollTop + away.card.getBoundingClientRect().top - away.view.top - UNDER_HEAD);
    // From here on it is a place someone reads, and no longer the end.
    staying.current = false;
    onScroll();
    away.card.querySelector<HTMLElement>(CARD)?.focus({ preventScroll: true });
  };

  return (
    <div className="relative flex min-h-0 flex-1 flex-col">
      <div
        ref={scroller}
        // The place is kept here, so the browser's own scroll anchoring stays out of it.
        className={cn("min-h-0 flex-1 overflow-y-auto [overflow-anchor:none]", GUTTERS)}
        onScroll={onScroll}
      >
        <div ref={content}>{children}</div>
      </div>
      {loading ? <MessagesLoading className={GUTTERS} /> : null}
      {waits || fresh ? (
        <div className="pointer-events-none absolute inset-x-0 bottom-1 flex flex-wrap justify-center gap-2 px-3 *:pointer-events-auto">
          {waits ? <WaitsPill {...waits} onClick={toCard} /> : null}
          {fresh ? <FreshPill onClick={toEnd} /> : null}
        </div>
      ) : null}
    </div>
  );
}

// It lies over words, so it stands off them.
const PILL = "rounded-full shadow-floating has-data-[icon=inline-start]:pr-2.5 has-data-[icon=inline-start]:pl-2";

/** Brings the reader to a card that waits for them and is out of sight. */
export function WaitsPill({ side, asks, onClick }: Waits & { onClick: () => void }) {
  return (
    <Button
      size="sm"
      title={asks || undefined}
      aria-label={asks ? `Waiting for you: ${asks}` : undefined}
      onClick={onClick}
      className={cn(
        PILL,
        "bg-tag-amber font-medium text-tag-amber-foreground hover:bg-tag-amber hover:brightness-95 focus-visible:bg-tag-amber focus-visible:brightness-95 dark:hover:brightness-115 dark:focus-visible:brightness-115",
      )}
    >
      <HugeiconsIcon icon={side === "above" ? ArrowUp02Icon : ArrowDown02Icon} strokeWidth={1.75} aria-hidden data-icon="inline-start" />
      Waiting for you
    </Button>
  );
}

/** Brings the reader to what came while they read further up. */
export function FreshPill({ onClick }: { onClick: () => void }) {
  return (
    <Button size="sm" variant="outline" onClick={onClick} className={cn(PILL, "bg-popover")}>
      <HugeiconsIcon icon={ArrowDown02Icon} strokeWidth={1.75} aria-hidden data-icon="inline-start" />
      New messages
    </Button>
  );
}
