import { describe, expect, it, vi } from "vitest";
import {
  applyMoves,
  capNote,
  createBatchRunsApi,
  groupFromResult,
  groupLine,
  isMovable,
  MAX_RUN_GROUPS,
  movedText,
  placesText,
  progressText,
  RunGroups,
  runState,
  startedText,
  togetherFacts,
  taskRunsInput,
  type TaskRunsResult,
} from "../batch-runs";
import type { Run } from "../types";
import { workingWord } from "@/features/chats/working-words";

const MAC = { where: "mac:m1", kind: "mac" as const, name: "Alex's MacBook Pro", billing: { model: "plan" as const, compute: "own" as const } };
const CLOUD = { where: "cloud", kind: "cloud" as const, name: "Otterflo cloud", billing: { model: "keys" as const, compute: "otterflo" as const } };

const run = (id: string, extra: Partial<Run> = {}) => ({ id, status: "running", location: null, sandbox: null, waiting: null, ...extra }) as Run;

describe("starting several runs (\"Running several at once\")", () => {
  it("posts the tasks with one agent, mode and place, and moves runs together", async () => {
    const request = vi.fn(async () => ({}) as never);
    const batch = createBatchRunsApi(request);
    await batch.startTaskRuns("ws 1", { taskIds: ["ENG-1", "ENG-2"], agent: "claude-code", mode: "accept_edits", where: "auto" });
    await batch.moveRuns("ws_1", { runIds: ["r1", "r2"], where: "cloud" });
    expect(request.mock.calls).toEqual([
      ["POST", "/v1/workspaces/ws%201/task-runs", { taskIds: ["ENG-1", "ENG-2"], agent: "claude-code", mode: "accept_edits", where: "auto" }],
      ["POST", "/v1/workspaces/ws_1/runs/move", { runIds: ["r1", "r2"], where: "cloud" }],
    ]);
  });

  it("takes the picker's agent, mode and place, and at most 20 tasks", () => {
    const ids = Array.from({ length: 24 }, (_, index) => `ENG-${index + 1}`);
    const input = taskRunsInput(ids, { agent: "claude-code", model: { provider: "anthropic", id: "claude-opus-5-5" }, mode: "ask_before_changes", where: "mac:m1", budget: { maxMinutes: 30 } });
    expect(input.taskIds).toHaveLength(20);
    expect(input.taskIds.at(-1)).toBe("ENG-20");
    expect(input).toEqual({ taskIds: ids.slice(0, 20), agent: "claude-code", mode: "ask_before_changes", where: "mac:m1" });
    expect(taskRunsInput(["ENG-1"], { agent: "builtin" })).toEqual({ taskIds: ["ENG-1"], agent: "builtin" });
    // Plan first goes with the batch as with one task, only when on.
    expect(taskRunsInput(["ENG-1"], { agent: "builtin", planFirst: true })).toEqual({ taskIds: ["ENG-1"], agent: "builtin", planFirst: true });
    expect(taskRunsInput(["ENG-1"], { agent: "builtin", planFirst: false })).toEqual({ taskIds: ["ENG-1"], agent: "builtin" });
    expect(capNote(20)).toBeNull();
    expect(capNote(24)).toBe("The first 20 of 24 run: at most 20 at once.");
  });

  it("says what started, what moved and what was skipped", () => {
    const started = Array.from({ length: 8 }, (_, index) => ({ taskId: `ENG-${index}`, run: run(`r${index}`) }));
    const skipped = [
      { taskId: "ENG-9", reason: "An agent is already working on this task." },
      { taskId: "ENG-10", reason: "You can't run this task." },
    ];
    expect(startedText({ started, skipped })).toBe("8 runs started · 2 skipped");
    expect(startedText({ started: started.slice(0, 1), skipped: [] })).toBe("1 run started");
    expect(startedText({ started: [], skipped })).toBe("No runs started · 2 skipped");
    expect(movedText({ moved: [{ runId: "r1", run: run("r9") }], skipped: [{ runId: "r2", reason: "It ended." }] })).toBe("1 run moved · 1 skipped");
    expect(movedText({ moved: [], skipped: [] })).toBe("No runs moved");
  });

  it("names where the runs went: the most first, then those still finding a place", () => {
    const runs = [
      run("1", { location: MAC }),
      run("2", { location: CLOUD }),
      run("3", { location: MAC }),
      run("4", { location: CLOUD }),
      run("5", { location: CLOUD }),
      run("6", { location: MAC }),
      run("7", { location: CLOUD }),
      run("8", { location: CLOUD }),
    ];
    expect(groupLine(runs)).toBe("8 runs started · 5 in Otterflo cloud, 3 on Alex's MacBook Pro");
    expect(placesText([run("1", { location: MAC }), run("2", { waiting: { for: { where: "server:s1", name: "team-server" }, since: "", reason: "asleep", offers: [] } }), run("3")])).toBe(
      "1 on Alex's MacBook Pro, 1 on team-server, 1 finding a place",
    );
    // Before any run has loaded, the line still counts them.
    expect(groupLine([], 8)).toBe("8 runs started");
  });

  it("reads each run's state, and which can move", () => {
    // At work, the run's otter word, which screen readers hear as "Working".
    expect(runState(run("1", { status: "running" }))).toEqual({ label: workingWord("1"), tone: "working", spoken: "Working" });
    expect(runState(run("2", { status: "running" })).label).toBe(workingWord("2"));
    expect(runState(run("1", { status: "queued" })).label).toBe("Queued");
    expect(runState(run("1", { status: "queued", waiting: { for: { where: MAC.where, name: MAC.name }, since: "", reason: "asleep", offers: [] } })).label).toBe("Waiting");
    expect(runState(run("1", { status: "waiting_approval" })).label).toBe("Waiting for you");
    expect(runState(run("1", { status: "finished" })).tone).toBe("done");
    expect(runState(run("1", { status: "failed" })).tone).toBe("failed");
    expect(runState(run("1", { status: "stopped" })).label).toBe("Stopped");
    expect(["queued", "running", "waiting_approval", "finished", "failed", "stopped"].filter((status) => isMovable({ status } as Run))).toEqual([
      "queued",
      "running",
      "waiting_approval",
    ]);
    expect(progressText([run("1"), run("2"), run("3", { status: "finished" }), run("4", { status: "queued" })])).toBe("2 working · 1 waiting · 1 done");
  });
});

describe("agents that were started together, in one line", () => {
  const says = (...statuses: Run["status"][]) =>
    togetherFacts(statuses.map((status) => ({ status })), statuses.length)
      .map(({ text, waits }) => (waits ? `[${text}]` : text))
      .join(" · ");

  it("says what goes on now: who works, who waits for the person, who hasn't had their turn", () => {
    expect(says("running", "running", "running", "waiting_approval")).toBe("3 agents at work · [1 waits for you]");
    expect(says("running", "waiting_approval", "waiting_approval", "queued")).toBe("1 agent at work · [2 wait for you] · 1 hasn't started yet");
    expect(says("waiting_approval", "finished")).toBe("[1 agent waits for you]");
    expect(says("queued", "queued")).toBe("2 agents haven't started yet");
    // What is over says so while others go on only when it went wrong.
    expect(says("running", "finished", "stopped")).toBe("1 agent at work");
    expect(says("running", "failed")).toBe("1 agent at work · 1 failed");
  });

  it("says how it ended once nothing goes on anymore, and only how many before any run is known", () => {
    expect(says("finished", "finished")).toBe("2 agents are done");
    expect(says("finished", "failed", "stopped")).toBe("1 agent is done · 1 failed · 1 stopped");
    expect(togetherFacts([], 1)).toEqual([{ text: "1 agent started" }]);
    expect(togetherFacts([], 4)).toEqual([{ text: "4 agents started" }]);
  });
});

describe("the group a batch makes", () => {
  const result: TaskRunsResult = {
    started: [
      { taskId: "ENG-1", run: run("r1") },
      { taskId: "ENG-2", run: run("r2") },
    ],
    skipped: [{ taskId: "ENG-3", reason: "An agent is already working on this task." }],
  };
  const titles = new Map([
    ["ENG-1", "Add CSV export to orders"],
    ["ENG-3", "Paginate the audit log"],
  ]);

  it("keeps each run with its task's title, and follows the runs a move started", () => {
    const group = groupFromResult(result, titles, "2026-12-03T12:00:00Z");
    expect(group.entries).toEqual([
      { runId: "r1", taskId: "ENG-1", title: "Add CSV export to orders" },
      { runId: "r2", taskId: "ENG-2", title: "ENG-2" },
    ]);
    expect(group.skipped).toEqual([{ taskId: "ENG-3", title: "Paginate the audit log", reason: "An agent is already working on this task." }]);
    const moved = applyMoves(group, [{ runId: "r2", run: run("r2-moved") }]);
    expect(moved.entries.map((entry) => entry.runId)).toEqual(["r1", "r2-moved"]);
    expect(applyMoves(group, [])).toBe(group);
  });

  it("keeps the newest few groups, and tells its screens", () => {
    const store = new RunGroups("ws_1", { stored: false });
    const listener = vi.fn();
    store.subscribe(listener);
    for (let index = 0; index < MAX_RUN_GROUPS + 1; index++) store.add(groupFromResult(result, titles, `2026-12-03T12:0${index}:00Z`));
    expect(store.get()).toHaveLength(MAX_RUN_GROUPS);
    expect(store.get()[0]!.startedAt).toBe(`2026-12-03T12:0${MAX_RUN_GROUPS}:00Z`);
    store.add(groupFromResult({ started: [], skipped: result.skipped }, titles, "2026-12-03T13:00:00Z"));
    expect(store.get()).toHaveLength(MAX_RUN_GROUPS);
    const first = store.get()[0]!;
    store.moved(first.id, [{ runId: "r1", run: run("r1-moved") }]);
    expect(store.get()[0]!.entries[0]!.runId).toBe("r1-moved");
    store.dismiss(first.id);
    expect(store.get().map((group) => group.id)).not.toContain(first.id);
    expect(listener).toHaveBeenCalledTimes(MAX_RUN_GROUPS + 1 + 2);
  });
});
