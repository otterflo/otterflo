import { useQuery } from "@tanstack/react-query";
import type { ReactNode } from "react";
import { HugeiconsIcon } from "@otterflo/ui/lib/icons";
import { firingsQuery, routineQuery } from "@/features/routines/api";
import { RoutineIcon } from "@/features/routines/bits";
import type { Routine } from "@/features/routines/types";
import { formatDay } from "@/features/tasks/format";
import { ONCE, useItems, useOpening } from "../../item-resolve";
import { routineFacts } from "../../item-views";
import { lastRuns, routineTrailing, runsLine } from "../record-facts";
import { RecordPanel, RecordRuns } from "../record-panel";
import { RecordDot, RecordRow, RecordRowLocked, RecordRowSkeleton } from "../record-row";
import { isForbidden, type RecordKindProps } from "./common";

/*
 * A routine's row (Paper "Chat · Record cards library", 01 and 03): its name and schedule, a dot
 * (on, or paused), when it runs next. Open: the agent's note, its last runs as small squares
 * (green, or the destructive color for one that failed) and the next one, Open routine.
 */

const ICON = <HugeiconsIcon icon={RoutineIcon} strokeWidth={1.5} aria-hidden />;

export function RoutineRecord({ routineId, rowId, note, fallback }: RecordKindProps & { routineId: string }) {
  const items = useItems();
  const opening = useOpening();
  const routine = useQuery({ ...routineQuery(items.workspaceId, routineId), ...ONCE });
  if (routine.isPending) return <RecordRowSkeleton />;
  if (!routine.data) return isForbidden(routine.error) ? <RecordRowLocked /> : <>{fallback}</>;
  const facts = routineFacts(routine.data);
  const go = opening({ kind: "routine", routine: routine.data });
  const schedule = facts.meta[facts.meta.length - 1];
  return (
    <RecordRow
      id={rowId}
      kind="routine"
      href={go.href}
      onGo={go.onOpen}
      icon={ICON}
      title={facts.title}
      suffix={schedule}
      lane={<RecordDot tone={routine.data.state === "paused" ? "muted" : "success"} />}
      trailing={routineTrailing(routine.data, items.now)}
      tooltip={[facts.title, ...facts.meta].join(" · ")}
    >
      <RoutinePanel routine={routine.data} note={note} go={go} />
    </RecordRow>
  );
}

function RoutinePanel({ routine, note, go }: { routine: Routine; note?: ReactNode; go: { href: string; onOpen: () => void } }) {
  const items = useItems();
  // Its firings, as its page lists them.
  const firings = useQuery({ ...firingsQuery(items.workspaceId, routine.id), ...ONCE });
  const runs = firings.data ? lastRuns(firings.data) : null;
  return (
    <RecordPanel note={note} primary={{ label: "Open routine", ...go }} meta={routine.owner?.name ? `${routine.owner.name}'s routine` : null}>
      {runs ? (
        <RecordRuns
          runs={runs.map((run) => ({ id: run.id, ok: run.ok, label: `${run.ok ? "Ran" : "Failed"} ${formatDay(run.at, items.now) ?? ""}`.trim() }))}
          line={runsLine(runs, routine.state === "paused" ? null : routine.nextRunAt, items.now)}
        />
      ) : null}
    </RecordPanel>
  );
}
