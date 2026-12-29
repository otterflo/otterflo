import type { PartIcon } from "@otterflo/ui/components/icon-slot";
import { AlertCircleIcon, HourglassIcon, MailSend01Icon, PauseIcon, StopCircleIcon } from "@otterflo/ui/lib/icons";
import { rowTime } from "@/lib/time";
import { changeTags, type ChangeTag } from "@/features/changes/change-tags";
import type { RunningRow } from "@/features/runs/running";
import { triggerIcon } from "./bits";
import { pausedText, routineGroups, routinesByTeam, standing, waitingFor } from "./display";
import { filterRoutines, type RoutineFilter } from "./filter";
import { describeTrigger } from "./triggers";
import type { PersonRef, Routine, Wrote } from "./types";

/*
 * The side panel of Routines, without its drawing: which routines are in it and in what order, and
 * what each row says. Plain functions, tested on their own; ./side-panel.tsx draws them.
 */

export interface PanelRoutines {
  /** By name, as the next one. */
  on: Routine[];
  paused: Routine[];
  /** How many there are in each team folder, whichever of them is on: what a click on it shows. */
  byTeam: ReadonlyMap<string, number>;
}

/** What the panel shows of all the routines a person can see. */
export function panelRoutines(routines: readonly Routine[], { filter, team, readerId }: { filter: RoutineFilter; team: string | null; readerId: string }): PanelRoutines {
  const wanted = filterRoutines(routines, filter, readerId);
  const { active, paused } = routineGroups(team ? wanted.filter((routine) => routine.folder.teamId === team) : wanted);
  return { on: active, paused, byTeam: routinesByTeam(wanted) };
}

export interface RoutineRowFacts {
  /** What starts it, or why it is paused. */
  icon: PartIcon | undefined;
  text: string;
  /** What its last run did, or that it waits. */
  tags: readonly ChangeTag[];
  /** When that run ended. */
  time: string | undefined;
  working: boolean;
}

/** One routine's row. `run` is what goes now (`useRoutineRuns`), `timeOf` how the time is said there. */
export function routineRow(
  routine: Routine,
  { readerId, run, now, timeOf = rowTime }: { readerId: string; run?: Pick<RunningRow, "id" | "status" | "startedAt"> | null; now: Date; timeOf?: typeof rowTime },
): RoutineRowFacts {
  const stands = standing(routine, run);
  const working = stands.kind === "working";
  if (routine.state === "paused") {
    // Run once more by hand it still says so.
    return { icon: PauseIcon, text: pausedText(routine, { userId: readerId }).short, tags: [], time: undefined, working };
  }
  const [first, ...more] = routine.triggers;
  const text = first ? describeTrigger(first, { short: true }) : "";
  return {
    icon: first ? triggerIcon(first) : undefined,
    text: more.length ? `${text} +${more.length}` : text,
    tags: lastRunTags(routine, stands.kind, readerId),
    time: "at" in stands ? timeOf(stands.at, now) : "since" in stands ? timeOf(stands.since, now) : undefined,
    working,
  };
}

/** One fact, the most useful first: it waits, it failed, something went out, what it changed. */
function lastRunTags(routine: Pick<Routine, "owner" | "lastRun">, stands: ReturnType<typeof standing>["kind"], readerId: string): ChangeTag[] {
  switch (stands) {
    case "waiting":
      return [waitingTag(routine.owner, readerId)];
    case "failed":
      return [{ tone: "red", text: "Failed", icon: AlertCircleIcon }];
    case "stopped":
      return [{ tone: "gray", text: "Stopped", icon: StopCircleIcon }];
    case "done":
      return wroteTags(routine.lastRun?.wrote);
    default:
      return [];
  }
}

/** Amber is for who it waits for. Anyone else reads whose answer it needs, in gray. */
export function waitingTag(owner: PersonRef, readerId: string): ChangeTag {
  const { isYours, label } = waitingFor(owner, readerId);
  return { tone: isYours ? "amber" : "gray", text: label, icon: HourglassIcon };
}

/** "Sent" for what went out through an account, else its lines or files. */
export function wroteTags(wrote: Wrote | null | undefined): ChangeTag[] {
  if (!wrote) return [];
  if (wrote.sent.length) return [{ tone: "green", text: "Sent", icon: MailSend01Icon }];
  // Not known how many: some.
  return changeTags({ changes: { added: wrote.added, removed: wrote.removed, files: wrote.files ?? 1 } });
}
