import { describe, expect, it, vi } from "vitest";
import type { RunStreamOptions, RunStreamStatus } from "../run-stream";
import { parseRunEvent, type Approval, type Run } from "../run-types";
import { RunsStore, type RunsStoreApi, type RunsStoreChange, type RunStreamLike } from "../runs-store";

const priya = { userId: "u_priya", name: "Priya Shah" };

function run(partial: Partial<Run> = {}): Run {
  return {
    id: "run-1",
    workspaceId: "ws",
    kind: "chat",
    chatId: "chat-1",
    taskId: null,
    agent: { id: "claude-code", name: "Claude Code", harness: "claude-code" },
    model: { provider: "anthropic", id: "claude-sonnet-5-5" },
    startedBy: priya,
    status: "running",
    mode: "ask_before_changes",
    budget: { maxCostCents: 500, maxMinutes: 30 },
    usage: { inputTokens: 0, outputTokens: 0, costCents: 0 },
    sandbox: { kind: "docker" },
    summary: null,
    error: null,
    changedFiles: [],
    conflicts: [],
    contentHidden: false,
    createdAt: "2026-11-22T09:00:00.000Z",
    startedAt: "2026-11-22T09:00:01.000Z",
    finishedAt: null,
    ...partial,
  };
}

const pending: Approval = {
  id: "ap-1",
  runId: "run-1",
  tool: "shell",
  title: "Run pnpm test",
  details: "Claude Code wants to use Shell.",
  input: { command: "pnpm test" },
  requestedFor: priya,
  createdAt: "2026-11-22T09:00:05.000Z",
  status: "pending",
  decision: null,
  message: null,
  decidedAt: null,
  expiresAt: null,
};

class FakeStream implements RunStreamLike {
  running = false;
  seq = 0;
  constructor(readonly options: RunStreamOptions) {}
  start() {
    this.running = true;
    this.options.onStatusChange?.("live");
  }
  stop() {
    this.running = false;
  }
  reconnectNow() {}
  emit(type: string, data: Record<string, unknown> = {}) {
    const event = parseRunEvent(type, { seq: ++this.seq, ...data });
    if (!event) throw new Error(`Bad event ${type}`);
    this.options.onEvent(event);
    if (type === "run.finished" || type === "run.failed") this.status("ended");
  }
  status(status: RunStreamStatus) {
    if (status !== "live" && status !== "reconnecting") this.running = false;
    this.options.onStatusChange?.(status);
  }
}

function setup(api: Partial<RunsStoreApi> = {}) {
  const streams: FakeStream[] = [];
  const changes: RunsStoreChange[] = [];
  const calls = {
    getRun: vi.fn(async (runId: string) => run({ id: runId })),
    stopRun: vi.fn(async () => {}),
    decideApproval: vi.fn(async (approvalId: string, decision: string, message?: string) => ({
      ...pending,
      id: approvalId,
      status: decision === "deny" ? ("denied" as const) : ("allowed" as const),
      decision: decision as Approval["decision"],
      message: message ?? null,
    })),
    ...api,
  };
  const store = new RunsStore({
    apiUrl: "http://api.test",
    api: calls,
    createStream: (options) => {
      const stream = new FakeStream(options);
      streams.push(stream);
      return stream;
    },
    onChange: (change) => changes.push(change),
  });
  return { store, streams, changes, calls };
}

const settle = () => new Promise((resolve) => setTimeout(resolve, 0));

describe("runs store", () => {
  it("streams a watched run and stops reading when nobody watches", async () => {
    const { store, streams, calls } = setup();
    const unwatch = store.watch("run-1");
    await settle();
    expect(calls.getRun).toHaveBeenCalledWith("run-1");
    expect(streams).toHaveLength(1);
    streams[0]!.emit("message.delta", { text: "Hi" });
    expect(store.getRun("run-1").blocks).toHaveLength(1);
    expect(store.getRun("run-1").stream).toBe("live");
    unwatch();
    expect(streams[0]!.running).toBe(false);
  });

  it("Stop: shows stopping until the API's run.stopped arrives, and the run leaves the active list", async () => {
    const { store, streams, calls } = setup();
    store.watch("run-1");
    await settle();
    streams[0]!.emit("run.started", { run: run() });
    expect(store.getActiveRuns().map((item) => item.runId)).toEqual(["run-1"]);

    const stopping = store.stop("run-1");
    expect(store.getRun("run-1").stopping).toBe(true);
    await stopping;
    expect(calls.stopRun).toHaveBeenCalledWith("run-1");
    expect(store.getRun("run-1").stopping).toBe(true);

    streams[0]!.emit("run.stopped", { by: priya });
    expect(store.getRun("run-1")).toMatchObject({ stopping: false, status: "stopped", stoppedBy: priya });
    expect(store.getActiveRuns()).toEqual([]);
    streams[0]!.emit("run.finished", { status: "stopped", summary: "Stopped before it finished.", usage: null, changedFiles: [], conflicts: [] });
    expect(store.getRun("run-1").ended).toBe(true);
  });

  it("Stop: a refusal clears the stopping state and reaches the caller", async () => {
    const refused = Object.assign(new Error("Only the person this run works for can stop it."), { status: 403 });
    const { store } = setup({ stopRun: vi.fn(async () => Promise.reject(refused)) });
    store.watch("run-1");
    await expect(store.stop("run-1")).rejects.toThrow("Only the person");
    expect(store.getRun("run-1").stopping).toBe(false);
  });

  it("Stop: a run with no event stream (someone else's chat run) is read again", async () => {
    const { store, streams, calls } = setup({
      getRun: vi
        .fn()
        .mockResolvedValueOnce(run({ contentHidden: true }))
        .mockResolvedValueOnce(run({ contentHidden: true }))
        .mockResolvedValue(run({ contentHidden: true, status: "stopped", finishedAt: "2026-11-22T09:01:00.000Z" })),
    });
    store.watch("run-1");
    await settle();
    streams[0]!.status("hidden");
    await settle();
    expect(store.getRun("run-1")).toMatchObject({ hidden: true, status: "running" });
    await store.stop("run-1");
    expect(calls.stopRun).toHaveBeenCalled();
    expect(store.getRun("run-1")).toMatchObject({ hidden: true, status: "stopped", stopping: false, ended: true });
  });

  it("answers an approval: the card settles when the API agrees, and the Inbox hears of it", async () => {
    const { store, streams, changes, calls } = setup();
    store.watch("run-1");
    await settle();
    streams[0]!.emit("run.started", { run: run() });
    streams[0]!.emit("approval.requested", { approval: pending });
    expect(store.getRun("run-1").status).toBe("waiting_approval");
    expect(changes).toContainEqual({ type: "approvals", runId: "run-1" });

    const answering = store.decide("run-1", "ap-1", "deny", { message: "Not now", by: priya });
    expect(store.getRun("run-1").deciding).toEqual({ "ap-1": "deny" });
    await answering;
    expect(calls.decideApproval).toHaveBeenCalledWith("ap-1", "deny", "Not now");
    expect(store.getRun("run-1")).toMatchObject({ deciding: {}, status: "running" });
    expect(store.getRun("run-1").approvals["ap-1"]).toMatchObject({ status: "denied", message: "Not now" });
  });

  it("keeps following a run started here until it ends, then tells the chat", async () => {
    const { store, streams, changes } = setup();
    store.seed("run-1", { agent: run().agent, startedBy: priya, kind: "chat", chatId: "chat-1", taskId: null, workspaceId: "ws" });
    expect(store.getActiveRuns()).toMatchObject([{ runId: "run-1", status: "queued" }]);
    const unwatch = store.watch("run-1", { follow: true });
    await settle();
    streams[0]!.emit("run.started", { run: run() });
    unwatch();
    expect(streams[0]!.running).toBe(true);
    streams[0]!.emit("run.finished", { status: "finished", summary: "Done.", usage: null, changedFiles: [], conflicts: [] });
    expect(changes).toContainEqual({ type: "ended", runId: "run-1", chatId: "chat-1" });
    expect(store.getActiveRuns()).toEqual([]);
  });

  it("merges the workspace's run list, follows the person's own runs and lets ended runs go", async () => {
    const { store, streams } = setup();
    const sams = run({ id: "run-2", startedBy: { userId: "u_sam", name: "Sam Lee" }, contentHidden: true, status: "waiting_approval" });
    store.setListedRuns([run({ id: "run-1" }), sams], { followFor: "u_priya" });
    await settle();
    expect(store.getActiveRuns().map((item) => [item.runId, item.status])).toEqual([
      ["run-1", "running"],
      ["run-2", "waiting_approval"],
    ]);
    // Priya's own run is read live; Sam's chat run isn't hers to read.
    expect(streams.map((stream) => stream.options.runId)).toEqual(["run-1"]);
    streams[0]!.emit("run.failed", { error: "The agent worker stopped." });
    expect(store.getActiveRuns().map((item) => item.runId)).toEqual(["run-2"]);
  });
});
