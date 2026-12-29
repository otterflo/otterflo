import { useMemo } from "react";
import { AskAboutChange } from "@/features/changes/thing-change";
import { HistoryLine, type LinePlace, type LineWords } from "@/features/changes/thing-history";
import { useHistoryState, useThingHistory, type HistoryState } from "@/features/changes/use-thing-history";
import { changeChips } from "./change-words";
import type { Names } from "./change-words";
import type { Routine } from "./types";
import { useNames } from "./use-names";
import { useRoutineChanges } from "./use-routine-changes";
import { useRoutineChat } from "./use-routines";
import type { RoutineChange } from "./versions";

type ShownChange = RoutineChange & { words: LineWords[] };

const Line = ({ change, ...place }: { change: ShownChange } & LinePlace) => <HistoryLine change={change} words={change.words} {...place} />;

/** A routine's History, which its header's clock opens in the chat's place, and the change its page shows for it. */
export function useRoutineHistory(routine: Routine): {
  state: HistoryState;
  /** Every change, the newest first; null while they are read. */
  changes: readonly RoutineChange[] | null;
  /** The one the page shows. Null: the page shows the routine. */
  change: RoutineChange | null;
  onBack?: () => void;
  names: Names;
} {
  const state = useHistoryState(routine.id);
  const known = useRoutineChanges(routine);
  const names = useNames(routine, state.open);
  const ownChat = useRoutineChat()(routine);
  const changes = useMemo(() => known.changes?.map((change): ShownChange => ({ ...change, words: changeChips(change, names) })) ?? null, [known.changes, names]);
  const { change, onBack } = useThingHistory(state, {
    history: { ...known, changes },
    line: Line,
    empty: "Nothing was changed about it yet.",
    box: ({ version, title }) => (
      <AskAboutChange
        about={{ kind: "routine", id: routine.id, label: title, parts: [{ kind: "version", id: version, label: title }] }}
        thing={{ kind: "routine", id: routine.id, label: routine.name }}
        chatId={ownChat}
        onFailed={() => state.show(state.picked)}
      />
    ),
  });
  return { state, changes, change, onBack, names };
}
