import { toast } from "@otterflo/ui/components/sonner";
import { useActiveWorkspace } from "@/lib/api/use-workspace";
import { at, urlIn, type NamedRef } from "@/lib/links";
import { errorText, ownerLeftRefusal, useRoutineAction, useRunNow, type RunNowOutcome } from "./api";
import type { Routine } from "./types";

/*
 * What a person does with a routine from wherever it shows, its page and its row in the side panel,
 * with what each answers: run it now, and turn it on or off.
 */

export interface RoutineActions {
  run: (routine: Routine) => void;
  /** Its start is on its way to the server. */
  starting: boolean;
  setOn: (routine: Routine, on: boolean) => void;
  /** What the person asked for while the server hasn't answered yet; null when there is nothing on its way. */
  turning: "on" | "off" | null;
}

export function useRoutineActions(): RoutineActions {
  const { workspace } = useActiveWorkspace();
  const runNow = useRunNow(workspace.id);
  const pause = useRoutineAction(workspace.id, "pause");
  const resume = useRoutineAction(workspace.id, "resume");

  return {
    run: (routine) => {
      if (!runNow.isPending) runNow.mutate(routine.id, { onSuccess: (outcome) => sayRun(routine, outcome) });
    },
    starting: runNow.isPending,
    setOn: (routine, on) =>
      on
        ? resume.mutate(routine.id, {
            onSuccess: () => toast.success(`${routine.name} is on`, { description: "It waits for what starts it. What it missed isn't run again." }),
            onError: (error) => toast.error("Couldn't turn it on", { description: ownerLeftRefusal(error) ? "Its owner left. Take it over to keep it running." : errorText(error) }),
          })
        : pause.mutate(routine.id, {
            onSuccess: () => toast.success(`${routine.name} is paused`, { description: "Nothing runs until it's on again." }),
            onError: (error) => toast.error("Couldn't pause it", { description: errorText(error) }),
          }),
    // Pressed twice while the server is slow, it is what was asked for last.
    turning: resume.isPending && !(pause.isPending && pause.submittedAt > resume.submittedAt) ? "on" : pause.isPending ? "off" : null,
  };
}

function sayRun(routine: Routine, outcome: RunNowOutcome): void {
  switch (outcome.kind) {
    case "started":
      toast.success(routine.state === "paused" ? "Running once" : "Running now", { description: whereItGoes(routine) });
      return;
    case "waits":
      toast.info("Its chat is busy", { description: outcome.message });
      return;
    case "still_running":
      toast.info("Still running", { description: outcome.message });
      return;
    case "daily_limit":
      toast.info("No runs left today", { description: outcome.message });
      return;
    case "failed_to_start":
      toast.error("Couldn't start", { description: outcome.message });
      return;
    case "error":
      toast.error("Couldn't run it", { description: outcome.message });
  }
}

function whereItGoes({ action, lanes }: Routine): string {
  if (action.kind === "chat") return "It writes in its chat.";
  return lanes.length ? `It makes a task in each of its ${lanes.length} lanes.` : "It makes a task and starts it.";
}

export function copyRoutineLink(workspaceSlug: string, routine: NamedRef): void {
  void navigator.clipboard
    .writeText(urlIn(workspaceSlug, at.routine(routine)))
    .then(() => toast.success("Link copied"))
    .catch(() => toast.error("Couldn't copy the link"));
}
