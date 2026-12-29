import type { KindRows } from "./row-registry";
import { mergeNewestFirst, type InboxLine, type InboxLineContext, type InboxRow, type InboxRowKind, type InboxSender } from "./rows";
import type { InboxSearch } from "./search";
import { JUST_YOU } from "./teams";

/*
 * The Inbox's one list: every kind's rows as lines by time, and what the address narrows them to. The
 * side panel draws it and the page takes the open item from it, so the two never differ. Plain
 * functions, so its rules are tested without a browser.
 */

/** An item, whatever its kind, with what the side panel and the page say about it. */
export interface InboxEntry extends InboxRow {
  kind: InboxRowKind;
  item: InboxRow;
  /** It was answered, or ended by itself. */
  handled: boolean;
  line: InboxLine;
}

export interface InboxEntries {
  waiting: InboxEntry[];
  handled: InboxEntry[];
}

export const entryOf = (kind: InboxRowKind, item: InboxRow, handled: boolean, context: Omit<InboxLineContext, "handled">): InboxEntry => ({
  key: item.key,
  at: item.at,
  kind,
  item,
  handled,
  line: kind.line(item, { ...context, handled }),
});

/**
 * Everything the kinds list, newest first. Two lists don't come at the same moment, so an item can be in
 * both: then what happened last counts, its answer or that it waits again.
 */
export function inboxEntries(kinds: readonly Pick<KindRows, "kind" | "rows">[], context: Omit<InboxLineContext, "handled">): InboxEntries {
  const of = (handled: boolean) => mergeNewestFirst(kinds.flatMap(({ kind, rows }) => (handled ? rows.handled : rows.needsYou).map((item) => entryOf(kind, item, handled, context))));
  const waiting = of(false);
  const handled = of(true);
  const handledAt = new Map(handled.map((entry) => [entry.key, entry.at]));
  const waits = waiting.filter(({ key, at }) => !(Date.parse(handledAt.get(key) ?? "") >= Date.parse(at)));
  const again = new Set(waits.map((entry) => entry.key));
  return { waiting: waits, handled: handled.filter((entry) => !again.has(entry.key)) };
}

/** What the address narrows the list to. */
export type InboxFilter = Pick<InboxSearch, "show" | "from"> & { team?: string | null };

/**
 * The rows a filter leaves. What an item holds (a lead's group, its agents' cards) stands in it and not
 * beside it, unless somebody looks for cards, or for who asks: then each card is a row of its own.
 */
export function narrowed(entries: readonly InboxEntry[], { show, from, team }: InboxFilter): InboxEntry[] {
  const cards = show === "approvals";
  const holders = cards || from ? [] : entries.filter((entry) => entry.kind.holds);
  return entries.filter(
    (entry) =>
      (!cards || entry.kind.approval) &&
      (!from || entry.kind.sender?.(entry.item)?.id === from) &&
      (!team || (team === JUST_YOU ? !entry.line.teamId : entry.line.teamId === team)) &&
      !holders.some((holder) => holder !== entry && holder.kind.holds?.(holder.item, entry.key)),
  );
}

/** How many handled ones show before See all. */
const LATEST_DONE = 4;

/** The handled ones the side panel shows, which J and K go through too. */
export const doneShown = (handled: readonly InboxEntry[], { done }: Pick<InboxSearch, "done">): readonly InboxEntry[] => (done ? handled : handled.slice(0, LATEST_DONE));

export interface InboxSenderCount extends InboxSender {
  /** How many of theirs wait. */
  count: number;
}

/** Who the waiting items come from, the most first. The one that is looked for stays in the list when its last one is answered. */
export function senders({ waiting, handled }: InboxEntries, chosen: string | undefined): InboxSenderCount[] {
  const found = new Map<string, InboxSenderCount>();
  for (const entry of waiting) {
    const sender = entry.kind.sender?.(entry.item);
    if (sender) found.set(sender.id, { ...sender, count: (found.get(sender.id)?.count ?? 0) + 1 });
  }
  if (chosen && !found.has(chosen)) {
    const its = handled.map((entry) => entry.kind.sender?.(entry.item)).find((sender) => sender?.id === chosen);
    found.set(chosen, its ? { ...its, count: 0 } : { id: chosen, label: chosen, face: { agent: { id: chosen } }, count: 0 });
  }
  return [...found.values()].sort((a, b) => b.count - a.count || a.label.localeCompare(b.label));
}

/** How many of these are about each team folder. */
export function byTeam(entries: readonly InboxEntry[]): ReadonlyMap<string, number> {
  const counts = new Map<string, number>();
  for (const { line } of entries) if (line.teamId) counts.set(line.teamId, (counts.get(line.teamId) ?? 0) + 1);
  return counts;
}

/** The server gives at most this many of a kind, so from there on a count says that there may be more. */
const MOST = 200;
export const countWords = (count: number): string | number => (count >= MOST ? `${MOST}+` : count);
