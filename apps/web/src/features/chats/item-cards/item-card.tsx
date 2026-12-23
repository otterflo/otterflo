import type { MouseEvent, ReactNode } from "react";
import { cn } from "@otterflo/ui/lib/utils";
import type { ItemFacts } from "./item-views";
import { opensHere } from "./item-links";
import { tipOf } from "./item-tip";

/*
 * An item named inside a sentence, in a chat answer (Paper "Chat · Record cards library", 04), a
 * page or a comment (Paper "Tasks · Smart links"): an unboxed mention, the kind's 14px icon and its
 * name in the link color, underlined on hover, its facts in the tip (./item-tip.tsx); a task shows
 * its status and its key. Lists of records in an answer draw as record rows instead (./records). Both are real links, so ⌘-click, Ctrl-click and the middle button open a
 * new tab, and a plain click opens the item here (`onOpen`, with the router).
 */

/**
 * `mention`: in a sentence; `text`: the words as written, as a quiet link, in a run's step names
 * (./work-line.tsx). A function draws the item itself, once it is read (a page's links:
 * features/files/editor/page/smart-links.tsx).
 */
export type ItemShape = "mention" | "text" | ((item: ShapedItem) => ReactNode);

export interface ShapedItem {
  href: string;
  icon: ReactNode;
  /** The icon is a tile of its own (a provider's logo). */
  ownTile?: boolean;
  facts: ItemFacts;
  onOpen: () => void;
  /** The words that link, as they were written: the `text` shape's, or a mention's own words in place of its name. */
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

/**
 * A mention: no box, the icon and the name in the link color. Keyboard focus underlines it, as
 * hover does (no ring, docs/design.md). With words of its own (`label`), it wraps with the sentence.
 */
export function ItemMention({ href, icon, facts, onOpen, label }: Omit<ShapedItem, "ownTile">) {
  // A task by its status and key; anything else by its name.
  const name = facts.kind === "task" && facts.prefix ? facts.prefix : facts.title;
  const about = {
    href,
    "data-item-mention": facts.kind,
    "aria-description": [titleLine(facts), metaLine(facts)].filter(Boolean).join(" · "),
    ...tipOf({ title: facts.title, meta: metaLine(facts), shown: label ? null : name }),
    onClick: (event: MouseEvent<HTMLAnchorElement>) => openHere(event, onOpen),
  };
  if (label) {
    return (
      <a {...about} className="group/mention text-link no-underline outline-none [&_svg]:size-3.5">
        <span className="mr-1 inline-flex align-[-0.125em]">{icon}</span>
        <span className="underline-offset-4 group-hover/mention:underline group-focus-visible/mention:underline">{label}</span>
      </a>
    );
  }
  return (
    <a
      {...about}
      className="group/mention inline-flex max-w-72 items-baseline gap-1 align-baseline text-link no-underline outline-none [&_svg]:size-3.5"
    >
      <span className="flex shrink-0 items-center self-center">{icon}</span>
      <span className="truncate underline-offset-4 group-hover/mention:underline group-focus-visible/mention:underline">{name}</span>
    </a>
  );
}

/** A mention while it loads, about its size. A span (mentions sit in sentences), drawn as the kit's Skeleton draws its bars. */
export function ItemMentionSkeleton({ className }: { className?: string }) {
  return (
    <span
      aria-busy="true"
      aria-label="Loading"
      data-item-mention="loading"
      className={cn("inline-block h-4 w-24 animate-pulse rounded-sm bg-accent align-middle motion-reduce:animate-none", className)}
    />
  );
}

/**
 * An item named inside a line of words (a step's name, a run's summary): the words as written,
 * a link that underlines on hover, and on keyboard focus darkens as on hover (no ring, docs/design.md).
 * A real link, as cards and chips are.
 */
export function ItemText({ href, facts, onOpen, label }: Pick<ShapedItem, "href" | "facts" | "onOpen" | "label">) {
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

/** An item as its shape: a mention, or the words. */
export function ItemShaped({ shape, ownTile: _ownTile, ...props }: ShapedItem & { shape: ItemShape }) {
  if (typeof shape === "function") return shape(props);
  return shape === "text" ? <ItemText {...props} /> : <ItemMention {...props} />;
}

/** The shape's loading state. Words show as written until their item is read (`fallback`); a shape that draws itself waits. */
export function ItemLoading({ shape, fallback }: { shape: ItemShape; fallback?: ReactNode }) {
  if (typeof shape === "function") return null;
  return shape === "text" ? <>{fallback}</> : <ItemMentionSkeleton />;
}
