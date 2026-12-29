import { describe, expect, it } from "vitest";
import { applyRunEvents, emptyRunState, withRun, type RunState } from "../run-state";
import { parseRunEvent, type Run, type RunEvent } from "../run-types";
import { newestSteps, runPieces, turnLine, turnSteps, type TurnLine } from "../work-lines";
import { workingWord } from "../working-words";

/*
 * The one line over an agent's turn, as plain data: what it does right now, whom it waits for, how
 * long it worked. And what that line opens: everything the turn did, in order, the newest first when
 * there is more than fits.
 */

const ALEX = { userId: "u-alex", name: "Alex Morgan" };
const SAM = { userId: "u-sam", name: "Sam Taylor" };

const run = (partial: Partial<Run> = {}): Run =>
  ({
    id: "run-1",
    workspaceId: "ws",
    kind: "chat",
    chatId: "chat-1",
    taskId: null,
    agent: { id: "otterflo", name: "Otterflo", harness: "otterflo" },
    model: { provider: "anthropic", id: "claude-sonnet-5-5" },
    startedBy: ALEX,
    status: "running",
    changedFiles: [],
    conflicts: [],
    summary: null,
    error: null,
    contentHidden: false,
    usage: { inputTokens: 0, outputTokens: 0, costCents: 0 },
    createdAt: "2026-12-03T10:00:00.000Z",
    startedAt: "2026-12-03T10:00:00.000Z",
    finishedAt: null,
    ...partial,
  }) as Run;

type Raw = [string, Record<string, unknown>];
const started = (stepId: string, title: string, extra: Record<string, unknown> = {}): Raw => ["step.started", { stepId, tool: { name: "read_file", server: "otterflo" }, title, ...extra }];
const done = (stepId: string): Raw => ["step.finished", { stepId, status: "ok", summary: "Done" }];

function stateOf(raw: Raw[], from: RunState = emptyRunState("run-1")): RunState {
  const events = [["run.started", { run: run() }] as Raw, ...raw].map(([type, data], index) => parseRunEvent(type, { seq: index + 1, ...data })).filter((event): event is RunEvent => event !== null);
  return applyRunEvents(from, events);
}

const words = (line: TurnLine | null) => (line ? line.parts.map((part) => (typeof part === "string" ? part : part.text)).join("") : null);
const lineOf = (state: RunState, viewer = ALEX, agentName: string | null = null) => turnLine(state, runPieces(state), viewer.userId, agentName);

describe("the line over a turn", () => {
  it("says the step it is on while it works, and its otter word before the first one", () => {
    const first = lineOf(stateOf([]));
    expect(first).toMatchObject({ state: "working", spoken: "Working" });
    expect(words(first)).toBe(workingWord("run-1"));
    expect(words(lineOf(stateOf([started("s1", "Read plan.md"), done("s1"), started("s2", "Read q4.md")])))).toBe("Reading q4.md");
  });

  it("says that it writes while its answer comes in, and works on after it", () => {
    const writing = stateOf([started("s1", "Read plan.md"), done("s1"), ["message.delta", { text: "The plan" }]]);
    expect(lineOf(writing)).toMatchObject({ state: "working", parts: ["Writing"] });
    const wrote = stateOf([["message.delta", { text: "The plan" }], ["message.completed", { messageId: "m1", text: "The plan" }]]);
    expect(words(lineOf(wrote))).toBe(workingWord("run-1"));
  });

  it("names only the place of a hidden step", () => {
    const hidden = stateOf([["step.started", { stepId: "s1", hidden: true, source: "Finance" }]]);
    expect(words(lineOf(hidden, SAM))).toBe("Working in Finance");
  });

  it("says whom it waits for: the reader, or someone else by name", () => {
    const waiting = stateOf([
      started("s1", "Save plan.md", { tool: { name: "write_file", server: "otterflo" } }),
      ["approval.requested", { approval: { id: "ap-1", runId: "run-1", tool: "write_file", title: "Save plan.md", details: "", input: {}, requestedFor: ALEX, status: "pending", createdAt: "2026-12-03T10:00:10.000Z" } }],
    ]);
    expect(lineOf(waiting)).toMatchObject({ state: "waiting", parts: ["Waiting for you"] });
    expect(lineOf(waiting, SAM)).toMatchObject({ state: "waiting", parts: ["Waiting for Alex"] });
  });

  it("says that it goes on once its subagents are done", () => {
    expect(lineOf({ ...stateOf([]), status: "waiting_helpers" })).toEqual({ state: "waiting", parts: ["Waiting for its subagents"] });
  });

  it("says how long it worked once it ended, with another agent's name before it", () => {
    const finished = run({ status: "finished", finishedAt: "2026-12-03T10:02:05.000Z" });
    const ended = withRun(stateOf([["run.finished", { status: "finished", summary: null, usage: null, changedFiles: [], conflicts: [] }]]), finished);
    expect(lineOf(ended)).toEqual({ state: "done", parts: ["Worked for 2 minutes"] });
    expect(words(lineOf(ended, ALEX, "Claude Code"))).toBe("Claude Code worked for 2 minutes");
  });

  it("knows an ended turn from the run itself, before its events have come or when they can't be read", () => {
    const only = withRun(emptyRunState("run-1"), run({ status: "stopped", finishedAt: "2026-12-03T10:00:42.000Z" }));
    expect(only.ended).toBe(false);
    expect(lineOf(only)).toEqual({ state: "done", parts: ["Worked for 42 seconds"] });
  });

  it("is not there for a run that never started: its own words say what it waits for", () => {
    expect(lineOf({ ...emptyRunState("run-1"), run: run({ status: "queued", startedAt: null }), status: "queued" })).toBeNull();
    expect(lineOf(withRun(emptyRunState("run-1"), run({ status: "failed", startedAt: null })))).toBeNull();
    expect(lineOf(emptyRunState("run-1"))).toBeNull();
  });
});

describe("what a turn did", () => {
  const steps = turnSteps(
    runPieces(
      stateOf([
        started("s1", "Read plan.md"),
        done("s1"),
        ["message.completed", { messageId: "m1", text: "Now the numbers." }],
        started("s2", "Read a.md"),
        done("s2"),
        started("s3", "Read b.md"),
        done("s3"),
        started("s4", 'Search for "churn"', { tool: { name: "search", server: "otterflo" } }),
        done("s4"),
        ["message.completed", { messageId: "m2", text: "Done." }],
      ]),
    ),
  );

  it("is one list, whatever it wrote in between", () => {
    expect(steps.map((step) => step.kind)).toEqual(["step", "group", "step"]);
  });

  it("shows the newest when there are many, and counts the steps before them", () => {
    expect(newestSteps(steps, 3)).toEqual({ shown: steps, earlier: 0 });
    const { shown, earlier } = newestSteps(steps, 1);
    expect(shown).toEqual([steps[2]]);
    // The group before it is two steps.
    expect(earlier).toBe(3);
  });
});
