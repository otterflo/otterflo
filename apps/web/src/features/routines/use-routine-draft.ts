import { useState } from "react";
import { change, edit, follow, isUnsaved, meanwhile, onTop, settle } from "./editing";
import type { RoutineDraft } from "./form";
import type { Routine } from "./types";
import { ChangedMeanwhile } from "./use-save-routine";

/** A routine's settings while a person changes them. */
export interface RoutineEditing {
  draft: RoutineDraft;
  change: (patch: Partial<RoutineDraft>) => void;
  /** For what fills itself in, such as the workspace's agent. */
  settle: (patch: Partial<RoutineDraft>) => void;
  /** Something is lost when they leave now. */
  isUnsaved: boolean;
  /** Someone else changed the instructions since they began to write in them: at other lines, which stay, or at the same ones. */
  meanwhile: "other lines" | "same lines" | null;
  /**
   * What they changed, on top of how the routine is at that moment. It throws `ChangedMeanwhile` where
   * someone changed the same lines of the instructions and the person hasn't seen it.
   */
  onTopOf: (now: Routine) => RoutineDraft;
}

/** They go on from how the routine is now, whoever changes it while they are open. A new one goes on from `start`. */
export function useRoutineDraft(routine: Routine): RoutineEditing;
export function useRoutineDraft(routine: Routine | null, start: RoutineDraft | undefined): RoutineEditing;
export function useRoutineDraft(routine: Routine | null, start?: RoutineDraft): RoutineEditing {
  const [state, setState] = useState(() => edit(routine, start));
  if (routine && state.base && routine !== state.base) setState(follow(state, routine));
  return {
    draft: state.draft,
    change: (patch) => setState((now) => change(now, patch)),
    settle: (patch) => setState((now) => settle(now, patch)),
    isUnsaved: isUnsaved(state),
    meanwhile: routine && meanwhile(state, routine),
    onTopOf: (now) => {
      if (now.instruction !== routine?.instruction && meanwhile(state, now) === "same lines") throw new ChangedMeanwhile();
      return onTop(state, now);
    },
  };
}
