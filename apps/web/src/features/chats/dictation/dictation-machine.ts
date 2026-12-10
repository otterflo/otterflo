import type { DictationError } from "./errors";

/*
 * The dictation control's states (contracts/product-api.md, "Dictation"), as a pure reducer the
 * control drives: idle → requesting (the microphone, or the browser's speech recognition) →
 * recording → transcribing → idle, and error, which a dismiss or a new start leaves. Each start
 * is a session of its own: an answer from an earlier one (a cancel while it was transcribing)
 * is ignored.
 */

export type DictationPhase = "idle" | "requesting" | "recording" | "transcribing" | "error";

/** What the composer hears (`onStateChange`): never `requesting` or `error`. */
export type ReportedDictationState = "idle" | "recording" | "transcribing";

export interface DictationState {
  phase: DictationPhase;
  /** Bumped by each start; events of an older session are ignored. */
  session: number;
  /** When recording began (ms), for the elapsed time. */
  startedAt: number | null;
  elapsedMs: number;
  /** Recording stopped itself at the longest a dictation may be. */
  stoppedAtMax: boolean;
  error: DictationError | null;
}

export type DictationEvent =
  | { type: "start" }
  | { type: "granted"; session: number; at: number }
  | { type: "denied"; session: number; error: DictationError }
  | { type: "tick"; at: number }
  | { type: "stop"; at: number }
  | { type: "max"; at: number }
  | { type: "cancel" }
  | { type: "transcribed"; session: number }
  | { type: "failed"; session: number; error: DictationError }
  | { type: "dismiss" };

export const INITIAL_DICTATION: DictationState = { phase: "idle", session: 0, startedAt: null, elapsedMs: 0, stoppedAtMax: false, error: null };

const settled = (state: DictationState, phase: "idle" | "error", error: DictationError | null = null): DictationState => ({
  ...state,
  phase,
  startedAt: null,
  error,
});

export function dictationReducer(state: DictationState, event: DictationEvent): DictationState {
  switch (event.type) {
    case "start":
      if (state.phase !== "idle" && state.phase !== "error") return state;
      return { phase: "requesting", session: state.session + 1, startedAt: null, elapsedMs: 0, stoppedAtMax: false, error: null };
    case "granted":
      if (state.phase !== "requesting" || event.session !== state.session) return state;
      return { ...state, phase: "recording", startedAt: event.at, elapsedMs: 0 };
    case "denied":
      if (state.phase !== "requesting" || event.session !== state.session) return state;
      return settled(state, "error", event.error);
    case "tick":
      if (state.phase !== "recording" || state.startedAt === null) return state;
      return { ...state, elapsedMs: Math.max(0, event.at - state.startedAt) };
    case "stop":
      // Nothing was recorded yet: a stop while asking is a cancel.
      if (state.phase === "requesting") return settled(state, "idle");
      if (state.phase !== "recording") return state;
      return { ...state, phase: "transcribing", elapsedMs: state.startedAt === null ? state.elapsedMs : Math.max(0, event.at - state.startedAt), startedAt: null };
    case "max":
      if (state.phase !== "recording") return state;
      return { ...state, phase: "transcribing", stoppedAtMax: true, elapsedMs: state.startedAt === null ? state.elapsedMs : Math.max(0, event.at - state.startedAt), startedAt: null };
    case "cancel":
      if (state.phase === "idle") return state;
      // A new session, so an answer still on its way is dropped.
      return { ...settled(state, "idle"), session: state.session + 1 };
    case "transcribed":
      if (state.phase !== "transcribing" || event.session !== state.session) return state;
      return settled(state, "idle");
    case "failed":
      if (event.session !== state.session || (state.phase !== "requesting" && state.phase !== "recording" && state.phase !== "transcribing")) return state;
      return settled(state, "error", event.error);
    case "dismiss":
      return state.phase === "error" ? settled(state, "idle") : state;
  }
}

/** What `onStateChange` says for a phase: asking for the microphone and errors are idle to the composer. */
export function reportedState(phase: DictationPhase): ReportedDictationState {
  return phase === "recording" || phase === "transcribing" ? phase : "idle";
}

/** Whether the mic button starts (true) or stops a dictation now. */
export const isBusy = (phase: DictationPhase) => phase === "requesting" || phase === "recording" || phase === "transcribing";

/** "0:07", "1:42", "10:00". */
export function formatElapsed(ms: number): string {
  const seconds = Math.max(0, Math.floor(ms / 1000));
  return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, "0")}`;
}
