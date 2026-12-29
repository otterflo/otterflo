import { describe, expect, it } from "vitest";
import {
  type DictationEvent,
  type DictationState,
  dictationReducer,
  formatElapsed,
  INITIAL_DICTATION,
  isBusy,
  reportedState,
} from "../dictation-machine";
import { NOTHING_HEARD, permissionDenied } from "../errors";
import { DICTATION_SHORTCUT, MIC_TIPS } from "../keys";

/*
 * The dictation control's states (contracts/product-api.md, "Dictation"): idle → requesting →
 * recording → transcribing → idle, errors, cancels, the 10-minute stop, what the composer hears and
 * what the mic's tip says.
 */

const run = (events: DictationEvent[], from: DictationState = INITIAL_DICTATION) => events.reduce(dictationReducer, from);

const recording = () => run([{ type: "start" }, { type: "granted", session: 1, at: 1_000 }]);

describe("dictation's states", () => {
  it("records, transcribes and goes back to idle", () => {
    const asking = run([{ type: "start" }]);
    expect(asking).toMatchObject({ phase: "requesting", session: 1, error: null });
    const going = dictationReducer(asking, { type: "granted", session: 1, at: 1_000 });
    expect(going).toMatchObject({ phase: "recording", startedAt: 1_000, elapsedMs: 0 });
    const ticked = dictationReducer(going, { type: "tick", at: 8_500 });
    expect(ticked.elapsedMs).toBe(7_500);
    const sent = dictationReducer(ticked, { type: "stop", at: 9_000 });
    expect(sent).toMatchObject({ phase: "transcribing", elapsedMs: 8_000, startedAt: null, stoppedAtMax: false });
    expect(dictationReducer(sent, { type: "transcribed", session: 1 })).toMatchObject({ phase: "idle", error: null });
  });

  it("stops itself at the longest a dictation may be, and still transcribes", () => {
    const stopped = dictationReducer(recording(), { type: "max", at: 601_000 });
    expect(stopped).toMatchObject({ phase: "transcribing", stoppedAtMax: true, elapsedMs: 600_000 });
    expect(dictationReducer(stopped, { type: "transcribed", session: 1 }).phase).toBe("idle");
  });

  it("cancels while recording: nothing is sent, and a late answer is dropped", () => {
    const canceled = dictationReducer(recording(), { type: "cancel" });
    expect(canceled).toMatchObject({ phase: "idle", session: 2 });
    // The earlier session's answer comes in after the cancel.
    expect(dictationReducer(canceled, { type: "transcribed", session: 1 })).toBe(canceled);
    expect(dictationReducer(canceled, { type: "failed", session: 1, error: NOTHING_HEARD })).toBe(canceled);
  });

  it("cancels while transcribing", () => {
    const sent = dictationReducer(recording(), { type: "stop", at: 2_000 });
    const canceled = dictationReducer(sent, { type: "cancel" });
    expect(canceled.phase).toBe("idle");
    expect(dictationReducer(canceled, { type: "transcribed", session: sent.session })).toBe(canceled);
  });

  it("treats a stop while asking for the microphone as a cancel, and ignores the late permission", () => {
    const asking = run([{ type: "start" }]);
    const stopped = dictationReducer(asking, { type: "stop", at: 500 });
    expect(stopped.phase).toBe("idle");
    expect(dictationReducer(stopped, { type: "granted", session: 1, at: 600 }).phase).toBe("idle");
  });

  it("shows a refused microphone as an error, which a dismiss or a new start leaves", () => {
    const error = permissionDenied("browser");
    const refused = run([{ type: "start" }, { type: "denied", session: 1, error }]);
    expect(refused).toMatchObject({ phase: "error", error });
    expect(dictationReducer(refused, { type: "dismiss" })).toMatchObject({ phase: "idle", error: null });
    expect(dictationReducer(refused, { type: "start" })).toMatchObject({ phase: "requesting", session: 2, error: null });
  });

  it("fails from any busy phase of its own session", () => {
    expect(dictationReducer(recording(), { type: "failed", session: 1, error: NOTHING_HEARD })).toMatchObject({ phase: "error", error: NOTHING_HEARD });
    const sent = dictationReducer(recording(), { type: "stop", at: 2_000 });
    expect(dictationReducer(sent, { type: "failed", session: 1, error: NOTHING_HEARD }).phase).toBe("error");
    expect(dictationReducer(INITIAL_DICTATION, { type: "failed", session: 0, error: NOTHING_HEARD })).toBe(INITIAL_DICTATION);
  });

  it("ignores events that don't fit the phase", () => {
    expect(dictationReducer(INITIAL_DICTATION, { type: "stop", at: 1 })).toBe(INITIAL_DICTATION);
    expect(dictationReducer(INITIAL_DICTATION, { type: "tick", at: 1 })).toBe(INITIAL_DICTATION);
    expect(dictationReducer(INITIAL_DICTATION, { type: "cancel" })).toBe(INITIAL_DICTATION);
    expect(dictationReducer(INITIAL_DICTATION, { type: "dismiss" })).toBe(INITIAL_DICTATION);
    const going = recording();
    expect(dictationReducer(going, { type: "start" })).toBe(going);
    expect(dictationReducer(going, { type: "granted", session: 1, at: 5 })).toBe(going);
  });

  it("tells the composer only idle, recording and transcribing", () => {
    expect(reportedState("idle")).toBe("idle");
    expect(reportedState("requesting")).toBe("idle");
    expect(reportedState("recording")).toBe("recording");
    expect(reportedState("transcribing")).toBe("transcribing");
    expect(reportedState("error")).toBe("idle");
    expect([isBusy("idle"), isBusy("requesting"), isBusy("recording"), isBusy("transcribing"), isBusy("error")]).toEqual([false, true, true, true, false]);
  });

  it("shows the elapsed time as m:ss", () => {
    expect(formatElapsed(0)).toBe("0:00");
    expect(formatElapsed(7_900)).toBe("0:07");
    expect(formatElapsed(102_000)).toBe("1:42");
    expect(formatElapsed(600_000)).toBe("10:00");
    expect(formatElapsed(-5)).toBe("0:00");
  });
});

describe("the mic's tip", () => {
  it("names the key that does what a click there does: Esc would drop what was said, so it isn't Stop's", () => {
    const now = recording();
    expect(dictationReducer(now, { type: "stop", at: 9_000 }).phase).toBe("transcribing");
    expect(dictationReducer(now, { type: "cancel" }).phase).toBe("idle");
    expect(MIC_TIPS[now.phase]).toEqual({ label: "Stop dictating", key: DICTATION_SHORTCUT });
    expect(MIC_TIPS.requesting).toEqual({ label: "Cancel dictation", key: "escape" });
    expect([MIC_TIPS.idle, MIC_TIPS.error].map(({ key }) => key)).toEqual([DICTATION_SHORTCUT, DICTATION_SHORTCUT]);
  });
});
