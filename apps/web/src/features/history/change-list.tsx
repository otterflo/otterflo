import { Fragment, memo, useContext, createContext, useEffect, useRef, useState } from "react";
import { cn } from "@otterflo/ui/lib/utils";
import { useNow } from "@/features/chats/use-now";
import type { ChangeDay, ChangeEntry } from "@/features/changes/change-entries";
import { atTime, dayHeading } from "@/lib/time";
import { useAgentActivity } from "@/shell/runtime/workspace-runtime";
import { ChangeRow } from "./change-row";
import { isInLine } from "./deeds";
import type { LineState } from "./line";
import { useWasNear, type NearWatch } from "./near";

/*
 * The changes by day. Each is drawn when it comes near what shows and stays from then on: until then
 * its title stands for it, so that searching the page finds it and a screen reader reads it.
 */

/** So many lines are drawn at once, whatever is known of the screen. */
const FIRST_LINES = 14;
/** A line with one line of words under it, with the space around it. */
const USUAL_HEIGHT = 80;
/** That space: `py-1.5`. */
const AROUND = 12;
/** A line that is new while someone looks comes when it was read, or after this. */
const FRESH_MS = 1_000;

export interface ChangeListProps extends LineState {
  days: readonly ChangeDay[];
  visit: { key: string; at: string } | null;
  /** How it was when the person left it. */
  left: { heights: ReadonlyMap<string, number>; near: ReadonlySet<string> } | null;
  watch: NearWatch;
}

const Watch = createContext<NearWatch | null>(null);

export function ChangeList({ days, visit, left, watch, pointed, openMenu }: ChangeListProps) {
  const now = new Date(useNow(60_000));
  const { nodes } = useAgentActivity();
  const newest = useNewestBefore(days);
  let count = 0;
  const lineOf = (entry: ChangeEntry) => (
    <Item
      key={entry.key}
      entry={entry}
      isAtWork={nodes.size > 0 && isIn(entry, nodes)}
      isFirst={count++ < FIRST_LINES || left?.near.has(entry.key) === true}
      isFresh={newest !== null && entry.at > newest}
      height={left?.heights.get(entry.key) ?? USUAL_HEIGHT}
      pointed={pointed?.entry === entry.key ? pointed : null}
      openMenu={openMenu !== null && isInLine(openMenu, entry) ? openMenu : null}
    />
  );
  return (
    <Watch value={watch}>
      {days.map(({ day, at, entries }, index) => {
        const heading = dayHeading(at, now);
        const older = visit ? entries.findIndex(({ key }) => key === visit.key) : -1;
        const id = `history-${day}`;
        return (
          <Fragment key={day}>
            {older === 0 ? <VisitLine at={visit!.at} now={now} /> : null}
            <section aria-labelledby={id} className={cn("flex flex-col", index > 0 && (older === 0 ? "pt-5" : "pt-11"))}>
              <h2 id={id} className="mb-3.5 flex h-6 min-w-0 items-baseline gap-2.5 px-1 text-md leading-6 font-semibold">
                <span className="shrink-0">{heading.name}</span>
                <span className="min-w-0 truncate text-sm font-normal text-muted-foreground">{heading.rest}</span>
              </h2>
              <ul className={LINES}>{(older > 0 ? entries.slice(0, older) : entries).map(lineOf)}</ul>
              {older > 0 ? (
                <>
                  <VisitLine at={visit!.at} now={now} />
                  <ul className={cn(LINES, "pt-3.5")}>{entries.slice(older).map(lineOf)}</ul>
                </>
              ) : null}
            </section>
          </Fragment>
        );
      })}
    </Watch>
  );
}

const LINES = "relative flex flex-col gap-5";

/** Between what is new since the person looked last, and what they know. */
function VisitLine({ at, now }: { at: string; now: Date }) {
  return (
    <p className="flex items-center gap-3 px-1 pt-5 text-xs leading-5 text-muted-foreground">
      You last looked {atTime(at, now)}
      <span aria-hidden className="h-px flex-1 bg-border" />
    </p>
  );
}

const isIn = (entry: ChangeEntry, nodes: ReadonlySet<string>) => entry.kind === "files" && entry.things.some(({ changes }) => changes.some(({ nodeId }) => nodes.has(nodeId)));

/** When the newest line was made that is on screen already. Null while there is none. */
function useNewestBefore(days: readonly ChangeDay[]): string | null {
  const newest = useRef<string | null>(null);
  useEffect(() => {
    newest.current = days[0]?.entries[0]?.at ?? newest.current;
  }, [days]);
  return newest.current;
}

const Item = memo(function Item({
  entry,
  isAtWork,
  isFirst,
  isFresh,
  height,
  pointed,
  openMenu,
}: LineState & { entry: ChangeEntry; isAtWork: boolean; isFirst: boolean; isFresh: boolean; height: number }) {
  const element = useRef<HTMLLIElement>(null);
  const isNear = useWasNear(element, useContext(Watch)!, isFirst || isFresh);
  const [waits, setWaits] = useState(isFresh);
  // What it had when it came. From then on the browser knows its height itself.
  const [guess] = useState(height);
  useEffect(() => {
    if (!waits) return;
    const timer = setTimeout(() => setWaits(false), FRESH_MS);
    return () => clearTimeout(timer);
  }, [waits]);
  return (
    <li
      ref={element}
      data-key={entry.key}
      style={isNear ? { containIntrinsicBlockSize: `auto ${guess - AROUND}px` } : { height: guess }}
      className={cn(
        // What is far from the screen isn't laid out. That cuts what reaches past the line, so its box is as wide as the page's margins.
        "-mx-4 -my-1.5 px-4 py-1.5 [content-visibility:auto] @min-[920px]/page:-mx-11 @min-[920px]/page:px-11",
        waits && "invisible absolute inset-x-0",
        // The small box at it reaches over the lines below.
        pointed?.isOpen && "relative z-5 [content-visibility:visible]",
      )}
    >
      {isNear ? <ChangeRow entry={entry} isAtWork={isAtWork} onRead={waits ? () => setWaits(false) : undefined} pointed={pointed} openMenu={openMenu} /> : entry.title}
    </li>
  );
});
