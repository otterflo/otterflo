import { describe, expect, it } from "vitest";
import { emptyRunView, type RunApproval, type RunStep, type RunView } from "../run-events";
import { cardsOf, placeText, runAbove, runLine, runNow, spentText, stepsOf, stepWords } from "../run-facts";
import type { ActivityItem, Run } from "../types";

const ME = "u-blake";
const minute = (count: number) => new Date(Date.parse("2026-12-28T09:00:00.000Z") + count * 60_000).toISOString();

const run = (more: Partial<Run> = {}): Run => ({
  id: "run-1",
  workspaceId: "ws",
  kind: "task",
  chatId: null,
  taskId: "CS-33",
  agent: { id: "claude-code", name: "Claude Code", harness: "claude-code" },
  model: { provider: "anthropic", id: "claude-opus-5-5" },
  startedBy: { userId: ME, name: "Blake Parker" },
  status: "running",
  mode: "auto",
  budget: { maxCostCents: 500, maxMinutes: 30 },
  usage: { inputTokens: 0, outputTokens: 0, costCents: null },
  sandbox: { kind: "hosted" },
  summary: null,
  error: null,
  changedFiles: [],
  conflicts: [],
  contentHidden: false,
  createdAt: minute(0),
  startedAt: minute(0),
  finishedAt: null,
  ...more,
});
const view = (more: Partial<RunView> = {}): RunView => ({ ...emptyRunView, status: "running", ...more });
const step = (more: Partial<RunStep> = {}): RunStep => ({ stepId: "s-1", title: "Read", tool: { name: "read_file", server: "otterflo" }, status: "ok", summary: null, paths: ["/Marketing/brand.md"], ...more });
const card = (more: Record<string, unknown> = {}): RunApproval =>
  ({ id: "ap-1", runId: "run-1", tool: "write_file", title: "Save plan.md", details: "", input: {}, requestedFor: { userId: ME, name: "Blake Parker" }, createdAt: minute(1), status: "pending", expiresAt: null, resolved: null, ...more }) as unknown as RunApproval;
const words = (parts: ReturnType<typeof stepWords>) => parts.map((part) => (typeof part === "string" ? part : part.text)).join("");

describe("how a run is now", () => {
  it("takes what its events say once it ended, and what is stored until then", () => {
    const stored = run({ summary: "Stored", changedFiles: ["/a.md"] });
    expect(runNow(stored, view({ summary: "Said", changedFiles: ["/b.md"] }))).toMatchObject({ status: "running", summary: "Stored", changedFiles: ["/a.md"] });
    expect(runNow(stored, view({ status: "finished", ended: true, summary: "Said", changedFiles: ["/b.md"] }))).toMatchObject({ status: "finished", summary: "Said", changedFiles: ["/b.md"] });
    expect(runNow(run({ status: "stopped" }), view({ status: "finished", ended: true })).status).toBe("stopped");
  });
});

describe("when an agent stands above the description", () => {
  const above = (more: Partial<Parameters<typeof runAbove>[0]>) => runAbove({ task: { status: "in_progress", running: null }, run: run({ finishedAt: minute(5) }), status: "finished", asks: false, items: [], ...more });
  const running = { runId: "run-1", agentName: "Claude Code", startedFor: "Blake Parker" } as never;

  it("does while it goes on, and until the task knows that it ended", () => {
    for (const status of ["queued", "running", "waiting_approval", "waiting_helpers"] as Run["status"][]) expect(above({ status })).toBe("going");
    expect(above({ status: "finished", task: { status: "in_progress", running } })).toBe("going");
    expect(above({ status: "finished", task: { status: "in_progress", running: null } })).toBeNull();
  });

  it("does when it is done and someone looks at that, not once the task has moved on", () => {
    expect(above({ task: { status: "in_review", running: null } })).toBe("review");
    expect(above({ task: { status: "done", running: null } })).toBeNull();
    expect(above({ status: "failed", task: { status: "in_review", running: null } })).toBe("failed");
  });

  it("does when it failed, for as long as the task is open", () => {
    expect(above({ status: "failed" })).toBe("failed");
    expect(above({ status: "failed", task: { status: "done", running: null } })).toBeNull();
    expect(above({ status: "failed", task: { status: "canceled", running: null } })).toBeNull();
  });

  it("does when it was stopped, until something else happens on the task", () => {
    const by = { userId: ME, name: "Blake Parker", agent: null };
    const itsEnd: ActivityItem = { type: "version", at: minute(5), by: { ...by, agent: { id: "claude-code", name: "Claude Code" } }, version: 3, changes: [{ field: "assignee", from: null, to: { type: "user", id: ME, name: "Blake Parker" } }] };
    const before: ActivityItem = { type: "version", at: minute(1), by, version: 2, changes: [{ field: "due" }] };
    const later: ActivityItem = { type: "version", at: minute(9), by, version: 4, changes: [{ field: "due" }] };
    expect(above({ status: "stopped", items: [before, itsEnd] })).toBe("stopped");
    expect(above({ status: "stopped", items: [before, itsEnd, later] })).toBeNull();
  });

  it("does while a question of its agent's waits, whatever became of the task", () => {
    expect(above({ task: { status: "done", running: null }, asks: true })).toBe("asks");
  });
});

describe("the questions that wait", () => {
  it("are the unanswered ones of a run that goes on", () => {
    const approvals = [card(), card({ id: "ap-2", resolved: { status: "allowed", decision: "allow_once" } })];
    expect(cardsOf({ approvals }, true, null).map(({ id }) => id)).toEqual(["ap-1"]);
  });

  it("are only the reader's own open ones once the run has ended: nothing says what became of the others", () => {
    const approvals = [card(), card({ id: "ap-2" })];
    expect(cardsOf({ approvals }, false, null)).toEqual([]);
    expect(cardsOf({ approvals }, false, new Set(["ap-2"])).map(({ id }) => id)).toEqual(["ap-2"]);
  });
});

describe("the line beside the agent's name", () => {
  const line = (more: Partial<Parameters<typeof runLine>[0]> = {}) => runLine({ run: run(), status: "running", view: view(), cards: [], me: ME, ...more });

  it("says what it does now", () => {
    expect(line({ view: view({ steps: [step(), step({ stepId: "s-2", status: "running" })] }) })).toMatchObject({ state: "working", parts: ["Reading ", { text: "brand.md" }] });
    expect(line({ view: view({ thinking: true }) })?.parts).toEqual(["Thinking"]);
    expect(line({ view: view({ streaming: "It's" }) })?.parts).toEqual(["Writing"]);
    expect(line()).toMatchObject({ state: "working", spoken: "Working" });
  });

  it("says whom it waits for, the reader first", () => {
    const sam = card({ id: "ap-2", requestedFor: { userId: "u-sam", name: "Sam Taylor" } });
    const cards = (...raw: RunApproval[]) => cardsOf({ approvals: raw }, true, null);
    expect(line({ status: "waiting_approval", cards: cards(sam, card()) })).toEqual({ state: "waiting", parts: ["Waiting for you"] });
    expect(line({ status: "waiting_approval", cards: cards(sam) })?.parts).toEqual(["Waiting for Sam"]);
    // Its questions haven't come yet: it asks the person it works for.
    expect(line({ status: "waiting_approval", me: "u-riley" })?.parts).toEqual(["Waiting for Blake"]);
    expect(line({ status: "waiting_helpers" as Run["status"] })?.parts).toEqual(["Waiting for its subagents"]);
  });

  it("says that its turn hasn't come, unless a note under it says for what it waits", () => {
    expect(line({ status: "queued" })?.parts).toEqual(["Waiting for its turn"]);
    expect(line({ status: "queued", waitsAt: "alex-server" })?.parts).toEqual(["Waiting for alex-server to start it"]);
    expect(line({ status: "queued", noted: true })).toBeNull();
  });

  it("says how long it worked, and nothing for one that never began", () => {
    expect(line({ status: "failed", run: run({ finishedAt: minute(4) }) })).toEqual({ state: "done", parts: ["Worked for 4 minutes"] });
    expect(line({ status: "failed", run: run({ startedAt: null, finishedAt: minute(10) }) })).toBeNull();
  });
});

describe("what it did", () => {
  it("leaves out the steps that only moved its checklist along", () => {
    const steps = [step({ stepId: "s-1", tool: { name: "TodoWrite", server: "sandbox" } }), step({ stepId: "s-2" })];
    expect(stepsOf({ steps }).map(({ stepId }) => stepId)).toEqual(["s-2"]);
  });

  it("names a step by what it did, and a hidden one only by its place", () => {
    expect(words(stepWords(step()))).toBe("Read brand.md");
    expect(words(stepWords(step({ status: "running" })))).toBe("Reading brand.md");
    expect(words(stepWords(step({ hidden: true, tool: null, title: "1 step in Customer data" })))).toBe("1 step in Customer data");
  });
});

describe("where it worked and what that cost", () => {
  const alexServer = { where: "server:1", name: "alex-server", kind: "server", billing: { model: "plan", compute: "own" } } as never;

  it("names the computer, else says what kind of place it was", () => {
    expect(placeText(run(), {})).toBe("in Otterflo cloud");
    expect(placeText(run({ sandbox: { kind: "mac", name: "Alex's MacBook Pro" } }), {})).toBe("on Alex's MacBook Pro");
    expect(placeText(run(), { location: alexServer })).toBe("on alex-server");
    expect(placeText(run({ sandbox: { kind: "runner", runnerId: "r-1" } }), {}, "Build server")).toBe("on Build server");
    expect(placeText(run({ sandbox: { kind: "runner", runnerId: "r-1" } }), {})).toBe("on a team server");
    expect(placeText(run({ sandbox: null }), {})).toBeNull();
  });

  it("gives a cost only when it is known", () => {
    const now = (status: Run["status"], costCents: number | null) => ({ status, usage: { inputTokens: 0, outputTokens: 0, costCents } });
    expect(spentText(run(), {}, now("running", null), ME)).toBe("30 min budget");
    expect(spentText(run(), {}, now("finished", 12), ME)).toBe("$0.12 of $5");
    expect(spentText(run(), {}, now("finished", null), ME)).toBeNull();
  });

  it("calls a plan the reader's own only when it is", () => {
    const now = { status: "finished" as const, usage: { inputTokens: 0, outputTokens: 0, costCents: null } };
    expect(spentText(run(), { location: alexServer }, now, ME)).toBe("Your Claude plan");
    expect(spentText(run(), { location: alexServer }, now, "u-riley")).toBe("Blake's own plan");
  });
});
