import type { MouseEvent, ReactNode } from "react";
import { Skeleton } from "@otterflo/ui/components/skeleton";
import { cn } from "@otterflo/ui/lib/utils";
import type { ItemFacts } from "./item-views";
import { opensHere } from "./item-links";

/*
 * An item in a chat answer (W04): a card when its link stands alone, a chip inside a sentence.
 * A card is one title line and one meta line, the whole card one link (with at most one action of
 * its own); a chip is the item's icon and name, cut short. Both are real links, so ⌘-click,
 * Ctrl-click and the middle button open a new tab, and a plain click opens the item here
 * (`onOpen`, with the router).
 */

/** `text`: the words as written, as a quiet link, in a run's step names (./work-line.tsx). */
export type ItemShape = "card" | "chip" | "text";

interface ItemLinkProps {
  href: string;
  icon: ReactNode;
  /** The icon is a tile of its own (a provider's logo): the card shows it as it is. */
  ownTile?: boolean;
  facts: ItemFacts;
  onOpen: () => void;
  /** For the `text` shape: the words that link, as the name wrote them. */
  label?: ReactNode;
}

/** A plain click opens the item here; any other click is the browser's. */
export function openHere(event: MouseEvent<HTMLAnchorElement>, onOpen: () => void): void {
  if (!opensHere(event)) return;
  event.preventDefault();
  onOpen();
}

const metaLine = (facts: ItemFacts) => facts.meta.join(" · ");
const titleLine = (facts: ItemFacts) => (facts.prefix ? `${facts.prefix} ${facts.title}` : facts.title);

/*
 * A card is First Light's (the review card's look, ../file-review.tsx): a 20px mark, the title and
 * the meta line, on a bordered card the answer's width. The whole card is the link (its name's
 * link covers it), and an `action` at its right is a link of its own, over it: a project's View
 * tasks (First Light, "05 Chat + Project").
 */
export function ItemCard({ href, icon, ownTile = false, facts, onOpen, action }: ItemLinkProps & { action?: ReactNode }) {
  const meta = metaLine(facts);
  return (
    <div className="group/item relative flex min-h-[72px] w-full items-center gap-2.5 rounded-xl border border-border bg-background px-4 py-3 transition-colors hover:bg-accent has-[[data-item-card]:focus-visible]:border-border-focus has-[[data-item-card]:focus-visible]:bg-accent">
      {ownTile ? icon : <span className="flex size-5 shrink-0 items-center justify-center text-foreground [&_svg]:size-5">{icon}</span>}
      <span className="flex min-w-0 flex-1 flex-col gap-0.5">
        <a
          href={href}
          data-item-card={facts.kind}
          title={titleLine(facts)}
          onClick={(event) => openHere(event, onOpen)}
          className="flex min-w-0 items-center gap-1.5 text-sm leading-5 font-medium tracking-[-0.01em] text-foreground no-underline outline-none after:absolute after:inset-0 after:rounded-xl after:content-['']"
        >
          {facts.prefix ? <span className="shrink-0 font-normal text-muted-foreground">{facts.prefix}</span> : null}
          <span className="truncate">{facts.title}</span>
        </a>
        {meta ? <span className="truncate text-xs text-muted-foreground">{meta}</span> : null}
      </span>
      {action ? <span className="relative z-[1] flex shrink-0 items-center">{action}</span> : null}
    </div>
  );
}

export function ItemChip({ href, icon, facts, onOpen }: Omit<ItemLinkProps, "ownTile">) {
  return (
    <a
      href={href}
      data-item-chip={facts.kind}
      title={[titleLine(facts), metaLine(facts)].filter(Boolean).join(" · ")}
      onClick={(event) => openHere(event, onOpen)}
      className="inline-flex h-5 max-w-72 items-center gap-1 rounded-sm border border-border bg-background px-1.5 align-bottom text-xs leading-4 text-foreground no-underline outline-none hover:bg-accent focus-visible:border-border-focus focus-visible:bg-accent [&_svg]:size-3.5"
    >
      <span className="flex shrink-0 items-center">{icon}</span>
      {facts.prefix ? <span className="shrink-0 text-muted-foreground">{facts.prefix}</span> : null}
      <span className="truncate">{facts.title}</span>
    </a>
  );
}

/** An item while it loads: the card's size, its two lines as bars. */
export function ItemCardSkeleton() {
  return (
    <div aria-busy="true" aria-label="Loading" data-item-card="loading" className="flex min-h-[72px] w-full items-center gap-2.5 rounded-xl border border-border bg-background px-4 py-3">
      <Skeleton className="size-5 shrink-0 rounded-[5px]" />
      <span className="flex min-w-0 flex-1 flex-col gap-2">
        <Skeleton className="h-2.5 w-48" />
        <Skeleton className="h-2 w-32" />
      </span>
    </div>
  );
}

/**
 * A chip while it loads, the chip's size. A span (chips sit in sentences), drawn as the kit's
 * Skeleton draws its bars.
 */
export function ItemChipSkeleton({ className }: { className?: string }) {
  return (
    <span
      aria-busy="true"
      aria-label="Loading"
      data-item-chip="loading"
      className={cn("inline-block h-5 w-28 animate-pulse rounded-sm bg-accent align-bottom motion-reduce:animate-none", className)}
    />
  );
}

/**
 * An item named inside a line of words (a step's name, a run's summary): the words as written,
 * a link that underlines on hover, and on keyboard focus darkens as on hover (no ring, docs/design.md).
 * A real link, as cards and chips are.
 */
export function ItemText({ href, facts, onOpen, label }: Pick<ItemLinkProps, "href" | "facts" | "onOpen" | "label">) {
  return (
    <a
      href={href}
      data-item-text={facts.kind}
      title={[titleLine(facts), metaLine(facts)].filter(Boolean).join(" · ")}
      onClick={(event) => openHere(event, onOpen)}
      className="rounded-[3px] text-inherit underline decoration-border underline-offset-[3px] outline-none hover:text-foreground hover:decoration-current focus-visible:text-foreground focus-visible:decoration-current"
    >
      {label ?? facts.title}
    </a>
  );
}

/** An item as its shape: the card, the chip or the words. `action` shows on the card only. */
export function ItemShaped({ shape, ownTile, action, ...props }: ItemLinkProps & { shape: ItemShape; action?: ReactNode }) {
  if (shape === "text") return <ItemText {...props} />;
  return shape === "card" ? <ItemCard ownTile={ownTile} action={action} {...props} /> : <ItemChip {...props} />;
}

/** The shape's loading state. Words show as written until their item is read (`fallback`). */
export function ItemLoading({ shape, fallback }: { shape: ItemShape; fallback?: ReactNode }) {
  if (shape === "text") return <>{fallback}</>;
  return shape === "card" ? <ItemCardSkeleton /> : <ItemChipSkeleton />;
}
