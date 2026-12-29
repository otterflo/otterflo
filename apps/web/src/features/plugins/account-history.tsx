import { useInfiniteQuery } from "@tanstack/react-query";
import { useMemo } from "react";
import { HeaderTime } from "@otterflo/ui/components/page-header";
import { Tag } from "@otterflo/ui/components/tag";
import { ruleWords } from "@otterflo/ui/lib/rule-words";
import { AskAboutChange, ChangeHead, UndoButton } from "@/features/changes/thing-change";
import { HistoryLine, type LinePlace, type LineWords } from "@/features/changes/thing-history";
import { useHistoryState, useThingHistory, type HistoryState } from "@/features/changes/use-thing-history";
import type { About } from "@/features/chats/beside/about";
import { latelyTag } from "@/features/tools/lately";
import { useActiveWorkspace } from "@/lib/api/use-workspace";
import { atTime, pageTime } from "@/lib/time";
import { useNow } from "@/lib/use-now";
import { useOpenItem } from "@/shell/use-open-item";
import { pluginActivityQuery } from "./api";
import { placeItem } from "./lately-section";
import { accountEntries, type AccountEntry } from "./rule-changes";
import type { Account, RuleChangeLine } from "./types";

/*
 * An account's History, which its header's clock and "History" open in the chat's place: what agents did
 * with it, and what changed about its rules in between. A line of what an agent did leads to where it
 * happened. A change of rules is shown on the page, at the rules it changed.
 */

/** What a save changed, small: "Ask first" struck out and "Always allow", or the names of the rules when there are several. */
function ruleChips(rules: readonly RuleChangeLine[]): LineWords[] {
  if (rules.length > 1) return rules.map(({ label }) => ({ text: label }));
  return rules.flatMap(({ from, to }): LineWords[] => [
    { text: ruleWords(from).label, mark: "removed" },
    { text: ruleWords(to).label, mark: "added" },
  ]);
}

/** A line of the History of an account, or of a custom plugin. */
export function AccountLine({ change, ...place }: { change: AccountEntry } & LinePlace) {
  const { me } = useActiveWorkspace();
  const opener = useOpenItem();
  if (!change.use) return <HistoryLine change={change} words={ruleChips(change.rules)} {...place} />;
  const target = placeItem(change.use.where);
  const tag = latelyTag(change.use, me.user.id);
  return (
    <HistoryLine
      change={change}
      note={tag ? <Tag tone={tag.tone}>{tag.text}</Tag> : undefined}
      {...place}
      // The page has nothing of its own to show for it.
      selected={false}
      onSelect={target ? () => opener.open(target) : place.onSelect}
    />
  );
}

export interface AccountHistory {
  state: HistoryState;
  /** The change of rules that the page shows. Null while it shows the account as it is. */
  change: AccountEntry | null;
  onBack?: () => void;
}

export function useAccountHistory(account: Pick<Account, "id" | "name" | "ruleChanges">): AccountHistory {
  const { workspace, me } = useActiveWorkspace();
  const state = useHistoryState(account.id);
  const activity = useInfiniteQuery(pluginActivityQuery(workspace.id, account.id));
  const lines = account.ruleChanges;
  const changes = useMemo(
    () =>
      activity.data
        ? accountEntries({ lines: lines ?? [], uses: activity.data.pages.flatMap((page) => page.items), older: activity.hasNextPage }, me.user.id)
        : null,
    [activity.data, activity.hasNextPage, lines, me.user.id],
  );
  const itself: About = { kind: "account", id: account.id, label: account.name };
  const { change, onBack } = useThingHistory(state, {
    history: {
      changes,
      failed: !activity.data && activity.isError,
      retry: () => void activity.refetch(),
      more: activity.hasNextPage ? () => void activity.fetchNextPage() : null,
      readingMore: activity.isFetchingNextPage,
    },
    line: AccountLine,
    empty: "No agent has used it yet, and nobody changed its rules.",
    box: (entry) =>
      entry.rules.length ? (
        <AskAboutChange
          about={{
            ...itself,
            label: entry.title,
            parts: entry.rules.map((line) => ({ kind: "rule", label: line.label, id: line.api ?? line.ability ?? undefined, text: `${ruleWords(line.from).label} → ${ruleWords(line.to).label}` })),
          }}
          thing={itself}
          onFailed={() => state.show(entry.key)}
        />
      ) : null,
  });
  return { state, change: change?.rules.length ? change : null, onBack };
}

/** On top of the page while it shows a change of its rules: what it was, who and when, and "Undo just this" where it can be undone. */
export function RulesChangeHead({ change, onBack, busy, onUndo }: { change: AccountEntry; onBack?: () => void; busy: boolean; onUndo: (() => void) | null }) {
  return (
    <ChangeHead change={change} onBack={onBack} className="mb-5 pt-0">
      {onUndo ? (
        <UndoButton loading={busy} onClick={onUndo}>
          Undo just this
        </UndoButton>
      ) : null}
    </ChangeHead>
  );
}

/** When its rules were changed last, and by whom. It opens that change and the rest of its History, and closes it. */
export function ChangedTime({ at: when, by, viewerId, open, onClick }: { at: string; by: { userId: string; name: string } | null | undefined; viewerId: string; open: boolean; onClick: () => void }) {
  const now = useNow(60_000);
  const who = by ? (by.userId === viewerId ? "you" : by.name) : null;
  const label = `Changed ${who ? `by ${who} ` : ""}${atTime(when, now)}`;
  return (
    <HeaderTime
      time={pageTime(when, now)}
      label={label}
      aria-label={`History. ${label}`}
      aria-pressed={open}
      onClick={onClick}
      className="aria-pressed:bg-selected aria-pressed:text-foreground aria-pressed:focus-visible:bg-selected-hover"
    />
  );
}
