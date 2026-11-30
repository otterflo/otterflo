import { describe, expect, it, vi } from "vitest";
import type { RunStreamOptions } from "../run-stream";
import { applyRunEvent, emptyRunState, withRun } from "../run-state";
import { parseRunEvent, type Run } from "../run-types";
import { RunsStore, type RunStreamLike } from "../runs-store";

/*
 * A chat's run card as its place changes (contracts/run-locations.md, "Fields and events"):
 * `run.waiting` and `run.rerouted` redraw the note when they arrive, and `run.started`, whose
 * Run leaves the place out, keeps it.
 */

const sam = { userId: "u_sam", name: "Sam Taylor" };
const MAC = { where: "mac:3f0c8a52-6d1e-4a8e-9a3c-2a9e7f1b0c11", name: "Sam's MacBook Pro" };
const SERVER = { where: "server:4a1d9b63-7e2f-4b9f-8b4d-3b0f8a2c1d22", name: "sam-server" };
const OWN = { model: "plan", compute: "own" } as const;

function run(partial: Partial<Run> = {}): Run {
  return {
    id: "run-1",
    workspaceId: "ws",
    kind: "chat",
    chatId: "chat-1",
    taskId: null,
    agent: { id: "claude-code", name: "Claude Code", harness: "claude-code" },
    model: { provider: "anthropic", id: "claude-sonnet-5-5" },
    startedBy: sam,
    status: "queued",
    mode: "ask_before_changes",
    budget: { maxCostCents: 500, maxMinutes: 30 },
    usage: { inputTokens: 0, outputTokens: 0, costCents: 0 },
    sandbox: { kind: "mac", runnerId: "3f0c8a52-6d1e-4a8e-9a3c-2a9e7f1b0c11" },
    summary: null,
    error: null,
    changedFiles: [],
    conflicts: [],
    contentHidden: false,
    createdAt: "2026-11-28T09:58:00.000Z",
    startedAt: null,
    finishedAt: null,
    location: { ...MAC, kind: "mac", billing: OWN },
    fallback: null,
    movedFrom: null,
    waiting: null,
    ...partial,
  };
}

const event = (type: string, seq: number, data: Record<string, unknown>) => {
  const parsed = parseRunEvent(type, { seq, ...data });
  if (!parsed) throw new Error(`Bad event ${type}`);
  return parsed;
};

const REROUTED = { from: MAC, to: { ...SERVER, kind: "server", billing: OWN }, reason: "asleep", billingChanged: false, allowedBy: null, at: "2026-11-28T09:59:30.000Z" };

describe("a chat run's place, live", () => {
  it("waits, is placed again, and keeps its note once it starts", () => {
    let state = withRun(emptyRunState("run-1"), run());
    state = applyRunEvent(state, event("run.waiting", 1, { for: MAC, since: "2026-11-28T09:58:05.000Z", reason: "asleep", offers: [] }));
    expect(state.run?.waiting).toMatchObject({ for: MAC, reason: "asleep" });

    state = applyRunEvent(state, event("run.rerouted", 2, REROUTED));
    expect(state.run).toMatchObject({ waiting: null, location: { name: "sam-server", kind: "server" }, fallback: { from: MAC, reason: "asleep" } });

    // The runner's run.started carries a Run without the place fields.
    const { location: _location, fallback: _fallback, movedFrom: _movedFrom, waiting: _waiting, ...bare } = run({ status: "running" });
    state = applyRunEvent(state, event("run.started", 3, { run: bare }));
    expect(state.run).toMatchObject({ status: "running", location: { name: "sam-server" }, fallback: { reason: "asleep" }, waiting: null });
  });

  it("drops a rerouted event without the whole location", () => {
    expect(parseRunEvent("run.rerouted", { seq: 1, ...REROUTED, to: SERVER })).toBeNull();
  });

  it("asks the API for the run again after run.rerouted: its sandbox and model are the new place's", async () => {
    let stream: { options: RunStreamOptions } | null = null;
    const getRun = vi.fn(async () => run());
    const store = new RunsStore({
      apiUrl: "http://api.test",
      api: { getRun, stopRun: vi.fn(async () => {}), decideApproval: vi.fn() },
      createStream: (options): RunStreamLike => {
        stream = { options };
        return { running: true, start: () => options.onStatusChange?.("live"), stop: () => {}, reconnectNow: () => {} };
      },
    });
    store.watch("run-1");
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(getRun).toHaveBeenCalledTimes(1);
    getRun.mockResolvedValueOnce(run({ location: { ...SERVER, kind: "server", billing: OWN }, sandbox: { kind: "server", runnerId: "4a1d9b63-7e2f-4b9f-8b4d-3b0f8a2c1d22" } }));
    stream!.options.onEvent(event("run.rerouted", 1, REROUTED));
    expect(store.getRun("run-1").run?.location?.name).toBe("sam-server");
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(getRun).toHaveBeenCalledTimes(2);
    expect(store.getRun("run-1").run?.sandbox?.kind).toBe("server");
    store.dispose();
  });
});
