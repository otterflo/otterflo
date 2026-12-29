import { createContext, useContext, useLayoutEffect, type ComponentProps, type ReactNode } from "react";
import { Button } from "@otterflo/ui/components/button";
import { IconSlot } from "@otterflo/ui/components/icon-slot";
import { PageBody } from "@otterflo/ui/components/page-body";
import { PageTitle } from "@otterflo/ui/components/page-title";
import { Tag } from "@otterflo/ui/components/tag";
import { CheckmarkCircle02Icon } from "@otterflo/ui/lib/icons";
import { cn } from "@otterflo/ui/lib/utils";
import { openItemClock } from "./open-item";
import type { InboxLine } from "./rows";

/*
 * The open item, filling the page: what it asks as the title, what there is to read in a sheet, and
 * the answers at the sheet's end, the yes at the far right. Every kind draws its item with these, so
 * the answers stand in the same place on each, and how one ended, or why nothing can be answered
 * right now, is said once.
 */

/** How an item ended. */
export interface ItemEnd {
  /** "You said yes at 9:31 AM". */
  words: ReactNode;
  /** What became of it: "Sent", or why it didn't go out. */
  note?: ReactNode;
  tone?: "good" | "bad";
  /** Where to go from here. */
  then?: ReactNode;
}

export interface ItemState {
  /** It was answered, or ended by itself: it says so where its answers were. */
  end: ItemEnd | null;
  /** Without a connection nothing can be answered, and no answer waits for one. */
  offline: boolean;
  /** It took the place of the one that was open: what changed in it. */
  changed?: string | null;
  /** Opens where it came from, for an item with no chat of its own beside it. */
  open: { label: string; onOpen: () => void } | null;
}

const ItemStateContext = createContext<ItemState>({ end: null, offline: false, open: null });

export const ItemStateProvider = ItemStateContext.Provider;

export const useItemState = (): ItemState => useContext(ItemStateContext);

/** What stands under the item's top row. */
export function ItemBody({
  above,
  title,
  tag,
  detail,
  children,
}: {
  /** A quiet word over the title: "Subject". */
  above?: ReactNode;
  title: ReactNode;
  /** Said only when it is news: "Late", "Over budget". */
  tag?: InboxLine["tag"];
  /** The quiet line under the title: whom it goes to, who asks and why. */
  detail?: ReactNode;
  children?: ReactNode;
}) {
  return (
    <PageBody>
      {above ? <div className="mb-[3px] text-sm text-muted-foreground">{above}</div> : null}
      <PageTitle>{title}</PageTitle>
      {tag || detail ? (
        <div className="mt-1.5 flex min-w-0 flex-wrap items-center gap-x-2.5 gap-y-1 text-sm text-muted-foreground">
          {tag ? (
            <Tag size="page" tone={tag.tone}>
              {tag.label}
            </Tag>
          ) : null}
          {detail ? <div className="min-w-0 wrap-anywhere">{detail}</div> : null}
        </div>
      ) : null}
      <div className="mt-[18px] flex min-w-0 flex-col gap-3">{children}</div>
    </PageBody>
  );
}

/** What there is to read, on a ground of its own. `ItemFooter` goes last in it. */
export function ItemSheet({ className, ...props }: ComponentProps<"div">) {
  // Nobody has read it before it is there.
  useLayoutEffect(() => openItemClock.read(performance.now()), []);
  return (
    <div
      data-slot="item-sheet"
      className={cn(
        "flex min-w-0 flex-col gap-3.5 rounded-xl border border-line-raised bg-card px-(--sheet-x) pt-7 pb-6 outline-none [--sheet-x:32px] @max-[620px]/page:[--sheet-x:20px]",
        className,
      )}
      {...props}
    />
  );
}

/** From edge to edge of its sheet, over a line, unless it is all there is. */
export const FOOTER = "-mx-(--sheet-x) -mb-6 border-t border-line-subtle py-3.5 pr-5 pl-(--sheet-x) first:-mt-7 first:border-t-0 not-first:mt-2.5";

/**
 * The end of a sheet: what an answer does or how long there is for one, and the answers, the yes
 * first. It is the first one for the keyboard too, and stands at the far right.
 */
export function ItemFooter({
  words,
  note,
  after,
  opens = true,
  bare = false,
  children,
  className,
}: {
  words?: ReactNode;
  /** Quiet, under the words or in their place. */
  note?: ReactNode;
  /** What can still be done once it ended: Undo. */
  after?: ReactNode;
  /** Whether it offers to open what it came from: not once that is deleted, or when an answer leads there. */
  opens?: boolean;
  /** It ends the page, with no sheet of its own: under several cards. */
  bare?: boolean;
  children?: ReactNode;
  className?: string;
}) {
  const { end, offline, open, changed } = useItemState();
  return (
    <div data-slot="item-footer" className={cn(!bare && FOOTER, "flex min-w-0 flex-wrap items-center gap-x-4 gap-y-3", className)}>
      <div className="min-w-0 flex-[1_1_200px] text-xs wrap-anywhere text-muted-foreground">
        {/* Always there, so a screen reader hears how it ended. */}
        <div role="status">
          {end ? <Ended {...end} /> : offline ? <p className="text-sm font-medium text-foreground">You're offline. Your answer needs a connection.</p> : changed ? <p className="text-sm font-medium text-foreground">{changed}</p> : null}
        </div>
        {end || offline ? null : (
          <>
            {words ? <p className="text-sm font-medium text-foreground">{words}</p> : null}
            {note ? <div className={cn(Boolean(words || changed) && "mt-0.5")}>{note}</div> : null}
          </>
        )}
      </div>
      <div className="ml-auto flex min-w-0 flex-row-reverse flex-wrap items-center gap-2">
        {(end ? after : children) ? (
          <fieldset disabled={offline} className="flex min-w-0 flex-row-reverse flex-wrap items-center gap-2">
            {end ? after : children}
          </fieldset>
        ) : null}
        {open && opens ? (
          <Button size="page" variant={end || !children ? "outline" : "ghost"} onClick={open.onOpen}>
            {open.label}
          </Button>
        ) : null}
      </div>
    </div>
  );
}

function Ended({ words, note, tone, then }: ItemEnd) {
  return (
    <>
      <p className="text-sm font-medium text-foreground">{words}</p>
      {note ? (
        <p className={cn("mt-0.5 flex min-w-0 items-start gap-1.5", tone === "bad" && "text-destructive")}>
          {tone === "good" ? <IconSlot icon={CheckmarkCircle02Icon} size={14} className="mt-px text-success" /> : null}
          <span className="min-w-0">{note}</span>
        </p>
      ) : null}
      {then ? <p className="mt-0.5">{then}</p> : null}
    </>
  );
}
