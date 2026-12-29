import { useSearch } from "@tanstack/react-router";
import { useMemo } from "react";
import { useActiveWorkspace } from "@/lib/api/use-workspace";
import { at } from "@/lib/links";
import { useTeamFilter } from "@/features/side-panel/team-filter";
import { useAnswered } from "./answered";
import { byTeam, inboxEntries, narrowed, senders, type InboxEntry, type InboxSenderCount } from "./inbox-list";
import { cardsCame, useKindRows } from "./row-registry";
import type { InboxLineContext, InboxRows } from "./rows";
import type { InboxSearch } from "./search";
import { JUST_YOU, useTeamReader } from "./teams";

const OWN = [JUST_YOU];
/** The team folder the list is narrowed to, or the person's own (`?team=none`). One that is gone hides nothing. */
export const useInboxTeam = () => useTeamFilter({ page: at.inbox(), words: OWN });

export interface InboxList {
  /** What needs the person, newest first, as the address narrows it. */
  waiting: readonly InboxEntry[];
  /** What was handled, the same way: the latest few, or everything with `?done=all`, or under a filter. */
  handled: readonly InboxEntry[];
  /** An item by its key, whatever the list is narrowed to. */
  find: (key: string) => InboxEntry | undefined;
  /** What agents ask is there: the list can be shown, and more may come. */
  came: boolean;
  /** Every kind's list came, or won't. */
  loaded: boolean;
  handledLoaded: boolean;
  /** The kinds whose list didn't come. */
  failed: ReadonlyArray<NonNullable<InboxRows<never>["failed"]>>;
  senders: readonly InboxSenderCount[];
  /** How many wait in each team folder, whichever of them is picked. */
  teamCounts: ReadonlyMap<string, number>;
  /** What an item's line needs that the item doesn't say. */
  context: Omit<InboxLineContext, "handled">;
}

/** The Inbox's list, for its side panel and its page alike. `whole`: with everything that was ever handled, to find an old one. */
export function useInboxList({ whole = false }: { whole?: boolean } = {}): InboxList {
  const { me } = useActiveWorkspace();
  const { show, done, from } = useSearch({ strict: false }) as InboxSearch;
  const team = useInboxTeam().chosen;
  const kinds = useKindRows({ handled: whole || done || show || from || team ? "all" : "latest", live: true });
  const teamOf = useTeamReader();
  const context = useMemo(() => ({ viewerId: me.user.id, teamOf }), [me.user.id, teamOf]);
  // The kinds are new objects on every render; their rows only when one of them changed.
  const rows = kinds.flatMap((each) => [each.rows.needsYou, each.rows.handled]);
  const entries = useMemo(() => inboxEntries(kinds, context), [context, ...rows]);
  const answered = useAnswered(entries.waiting);
  const lists = useMemo(() => {
    // What was answered here is gone at once, also while the server's list still has it.
    const waiting = answered.size ? entries.waiting.filter((entry) => !answered.has(entry.key)) : entries.waiting;
    const byKey = new Map([...entries.handled, ...entries.waiting].map((entry) => [entry.key, entry]));
    return {
      waiting: narrowed(waiting, { show, from, team }),
      handled: narrowed(entries.handled, { show, from, team }),
      senders: senders({ waiting, handled: entries.handled }, from),
      teamCounts: byTeam(narrowed(waiting, { show, from })),
      find: (key: string) => byKey.get(key),
    };
  }, [entries, answered, show, from, team]);
  return {
    ...lists,
    came: cardsCame(kinds),
    loaded: kinds.every((each) => each.rows.loaded),
    handledLoaded: kinds.every((each) => each.rows.handledLoaded),
    failed: kinds.flatMap((each) => each.rows.failed ?? []),
    context,
  };
}
