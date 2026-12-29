import { useQuery } from "@tanstack/react-query";
import { useEffect, useLayoutEffect, useMemo, useRef, type ComponentType, type KeyboardEvent, type ReactNode, type Ref, type RefObject } from "react";
import { Button } from "@otterflo/ui/components/button";
import { Face } from "@otterflo/ui/components/face";
import { Skeleton } from "@otterflo/ui/components/skeleton";
import { moveRovingFocus } from "@otterflo/ui/lib/roving";
import { cn } from "@otterflo/ui/lib/utils";
import { useNow } from "@/features/chats/use-now";
import { membersQuery } from "@/lib/api/queries";
import { useActiveWorkspace } from "@/lib/api/use-workspace";
import { clockTime, dayLine } from "@/lib/time";
import type { EntryBy } from "./change-entries";

/*
 * What changed about one thing, by day, the newest first: the list a header's clock opens in the
 * chat's place, the same for a file, a design, a routine and a task. A page gives it the changes, and
 * shows the one that is picked itself; ./use-thing-history.tsx puts the two beside each other.
 */

/** One change of a thing, as a line in its History. */
export interface ThingChange {
  /** Stays the same while the change goes on. */
  key: string;
  at: string;
  by: EntryBy;
  /** What was done, in a few words: "Reorder moved up". */
  title: string;
}

/** What a page knows of its thing's changes. */
export interface ThingChanges<Change extends ThingChange = ThingChange> {
  /** The newest first. Null while they are read. */
  changes: readonly Change[] | null;
  /** They couldn't be read. */
  failed?: boolean;
  retry?: () => void;
  /** Reads older ones. Null or left out when these are all. */
  more?: (() => void) | null;
  readingMore?: boolean;
}

/** What the list says about a line of its own. Give all of it to `HistoryLine`. */
export interface LinePlace {
  time: string;
  selected: boolean;
  /** The one line that Tab leads to. */
  tabbable: boolean;
  onSelect: () => void;
}

export interface ThingHistoryProps<Change extends ThingChange> {
  history: ThingChanges<Change>;
  /** The key of the change on the page. */
  selected: string | null;
  onSelect: (key: string) => void;
  /**
   * Draws a line, when it takes more than the change's own title: a component of its own, so it may
   * read files once it is on screen. It gives back a `HistoryLine`.
   */
  line?: ComponentType<{ change: Change } & LinePlace>;
  /** When nothing changed yet. */
  empty?: ReactNode;
  /** Stays under the list: a line to ask about the change that is picked (./thing-change.tsx, `AskAboutChange`). */
  box?: ReactNode;
}

export function ThingHistory<Change extends ThingChange>({ history, selected, onSelect, line: Line = PlainLine, empty = "Nothing changed here yet.", box }: ThingHistoryProps<Change>) {
  const { changes, more } = history;
  const days = useDays(changes);
  const list = useRef<HTMLDivElement>(null);
  useCursorOnPicked(list, changes !== null && changes.length > 0);

  if (history.failed) {
    return (
      <div className="flex flex-col items-start gap-2.5 px-5 py-3 text-sm text-muted-foreground">
        Couldn't load what changed.
        {history.retry ? (
          <Button variant="outline" onClick={history.retry}>
            Try again
          </Button>
        ) : null}
      </div>
    );
  }
  if (!changes) return <LineSkeletons />;
  if (changes.length === 0 && !more) return <p className="px-5 py-3 text-sm text-muted-foreground">{empty}</p>;

  const reachable = changes.some(({ key }) => key === selected) ? selected : changes[0]?.key;
  return (
    <>
      <div
        ref={list}
        role="listbox"
        aria-label="Changes"
        className="flex min-h-0 flex-1 flex-col overflow-y-auto overscroll-contain px-2.5 pb-4"
        onKeyDown={(event: KeyboardEvent<HTMLDivElement>) => {
          if (moveRovingFocus(event.currentTarget, "[role=option]", event.nativeEvent)) event.preventDefault();
        }}
      >
        {days.map(({ day, items }) => (
          <div key={day} role="group" aria-label={day} className="flex flex-col">
            <div aria-hidden className="px-2.5 pt-3 pb-1.5 text-sm text-muted-foreground">
              {day}
            </div>
            {items.map((change) => (
              <Line key={change.key} change={change} time={clockTime(change.at)} selected={change.key === selected} tabbable={change.key === reachable} onSelect={() => onSelect(change.key)} />
            ))}
          </div>
        ))}
        {more ? (
          <Button variant="ghost" className="mt-2 self-start text-muted-foreground" loading={history.readingMore} onClick={more}>
            Show older changes
          </Button>
        ) : null}
      </div>
      {box ? <div className="shrink-0 px-4 pt-2 pb-4">{box}</div> : null}
    </>
  );
}

/** Each day of a list, in the order the changes came. */
function useDays<Change extends ThingChange>(changes: readonly Change[] | null): { day: string; items: Change[] }[] {
  // Midnight makes today Friday, so a list that stays open turns with it.
  const tick = useNow(60_000);
  const today = dayLine(new Date(tick).toISOString(), new Date(0));
  return useMemo(() => {
    const now = new Date(tick);
    const days = new Map<string, Change[]>();
    for (const change of changes ?? []) {
      const day = dayLine(change.at, now);
      const items = days.get(day);
      if (items) items.push(change);
      else days.set(day, [change]);
    }
    return [...days].map(([day, items]) => ({ day, items }));
  }, [changes, today]);
}

/**
 * The list comes up because someone asked for it: once it is there the cursor is on the change the page
 * shows, unless they went on somewhere else meanwhile.
 */
function useCursorOnPicked(list: RefObject<HTMLDivElement | null>, ready: boolean) {
  const before = useRef<Element | null>(null);
  useLayoutEffect(() => {
    before.current = document.activeElement;
  }, []);
  useEffect(() => {
    if (!ready) return;
    const row = list.current?.querySelector<HTMLElement>("[role=option][tabindex='0']");
    const now = document.activeElement;
    const isWaiting = now === null || now === document.body || now === before.current || now === list.current?.closest("[data-pane]");
    if (!row || !isWaiting) return;
    row.focus({ preventScroll: true });
    row.scrollIntoView?.({ block: "nearest" });
  }, [ready, list]);
}

/** Some words of what changed, small: "132 words" struck out, "32 words" green, "1 sentence moved" gray. */
export interface LineWords {
  text: string;
  mark?: "removed" | "added";
}

const CHIPS = {
  removed: "bg-tag-red text-tag-red-foreground line-through",
  added: "bg-tag-green text-tag-green-foreground no-underline forced-colors:underline",
  none: "bg-chip text-chip-foreground in-aria-selected:bg-selected-hover",
} as const;

export interface HistoryLineProps extends LinePlace {
  change: Pick<ThingChange, "by" | "title">;
  /** When it is known more exactly than `change.title`. */
  title?: string;
  /** What changed in a word or two, beside who did it. */
  words?: readonly LineWords[];
  /** One more line, for the change that is picked: the message that asked for it. */
  note?: ReactNode;
  /** What is watched to read a file only once its line is on screen. */
  ref?: Ref<HTMLButtonElement>;
}

/** A line of the list: who, what and when. */
export function HistoryLine({ change, title = change.title, words = [], note, ref, time, selected, tabbable, onSelect }: HistoryLineProps) {
  return (
    <button
      ref={ref}
      type="button"
      role="option"
      aria-selected={selected}
      tabIndex={tabbable ? 0 : -1}
      onClick={onSelect}
      className={cn(
        "flex w-full shrink-0 items-start gap-2.5 rounded-[10px] px-2.5 py-2 text-start outline-none",
        // A long history draws only what is on screen.
        "[contain-intrinsic-block-size:auto_54px] [content-visibility:auto]",
        selected ? "bg-selected focus-visible:bg-selected-hover" : "hover:bg-accent focus-visible:bg-accent",
      )}
    >
      <ChangeFace by={change.by} className="mt-[5px]" />
      <span className="flex min-w-0 flex-1 flex-col gap-0.5">
        <span className="flex min-w-0 items-baseline gap-3">
          {/* A title that is read once its line is on screen may not make the line higher. */}
          <span dir="auto" className={cn("min-w-0 flex-1 text-[15px] leading-5", title === change.title ? "line-clamp-2 wrap-anywhere" : "truncate")}>
            {title}
          </span>
          <span className="shrink-0 text-[12px] leading-4 text-muted-foreground tabular-nums">{time}</span>
        </span>
        <span className="flex h-4 min-w-0 items-center gap-2 text-[12px] leading-4 text-muted-foreground">
          <bdi className="min-w-0 truncate">{change.by.text}</bdi>
          {words.length > 0 ? (
            <span className="flex min-w-0 shrink-[3] gap-1 font-medium">
              {words.map((each, index) => {
                const Chip = each.mark === "removed" ? "del" : each.mark === "added" ? "ins" : "span";
                // What came lies right against what it took the place of.
                const isPair = (one?: LineWords, other?: LineWords) => one?.mark === "removed" && other?.mark === "added";
                return (
                  <Chip
                    key={index}
                    dir="auto"
                    className={cn("min-w-0 truncate rounded-[5px] px-[5px] leading-[18px]", CHIPS[each.mark ?? "none"], isPair(words[index - 1], each) && "-ms-1 rounded-s-none", isPair(each, words[index + 1]) && "rounded-e-none")}
                  >
                    {each.text}
                  </Chip>
                );
              })}
            </span>
          ) : null}
        </span>
        {note ? <span className="mt-1.5 flex min-w-0 items-center gap-1.5 text-[12px] leading-4 text-muted-foreground">{note}</span> : null}
      </span>
    </button>
  );
}

function PlainLine({ change, ...place }: { change: ThingChange } & LinePlace) {
  return <HistoryLine change={change} {...place} />;
}

/** Who did it. The words beside it have the name. */
export function ChangeFace({ by, size = 28, className }: { by: EntryBy; size?: 24 | 28; className?: string }) {
  const { workspace } = useActiveWorkspace();
  const members = useQuery(membersQuery(workspace.id)).data;
  if (by.agent) return <Face aria-hidden agent={{ harness: by.agent.id, name: by.agent.name }} size={size} className={className} />;
  return <Face aria-hidden name={by.name.trim() || "Someone"} picture={members?.find(({ userId }) => userId === by.userId)?.image} size={size} className={className} />;
}

function LineSkeletons() {
  return (
    <div aria-busy="true" aria-label="Loading" className="flex flex-col px-2.5 pt-[38px]">
      {[180, 220, 150, 200].map((width) => (
        <div key={width} className="flex h-[54px] items-start gap-2.5 px-2.5 py-2">
          <Skeleton className="mt-[5px] size-7" />
          <div className="flex flex-col gap-2 pt-1.5">
            <Skeleton className="h-2.5" style={{ width }} />
            <Skeleton className="h-2 w-24" />
          </div>
        </div>
      ))}
    </div>
  );
}
