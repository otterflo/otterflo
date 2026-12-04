import { vi } from "vitest";
import type { RunStreamOptions, RunStreamStatus } from "@/features/chats/run-stream";
import { parseRunEvent, type Approval, type Run } from "@/features/chats/run-types";
import { RunsStore, type RunStreamLike } from "@/features/chats/runs-store";
import type { TreeNode } from "@/lib/tree/tree-state";
import { parseActiveRuns, type ActiveRunEntry } from "../api";

/* Made-up runs, a runs store with streams the test drives, and tree nodes, for the runs feature's tests. */

export const ALEX = { userId: "u-alex", name: "Alex Morgan" };
export const SAM = { userId: "u-sam", name: "Sam Taylor" };
export const AD_PATH = "/Marketing/Spring launch/Designs/Instagram feed ad 4:5.html";

export function run(partial: Partial<Run> = {}): Run {
  return {
    id: "run-fix",
    workspaceId: "ws",
    kind: "fix",
    chatId: null,
    taskId: null,
    agent: { id: "otterflo", name: "Otterflo", harness: "otterflo" },
    model: { provider: "anthropic", id: "claude-haiku-5-5" },
    startedBy: ALEX,
    status: "running",
    mode: "accept_edits",
    budget: { maxCostCents: 100, maxMinutes: 2 },
    usage: { inputTokens: 0, outputTokens: 0, costCents: 0 },
    sandbox: null,
    summary: null,
    error: null,
    changedFiles: [],
    conflicts: [],
    contentHidden: false,
    createdAt: "2026-12-03T09:59:00.000Z",
    startedAt: "2026-12-03T09:59:02.000Z",
    finishedAt: null,
    path: AD_PATH,
    ...partial,
  };
}

/** The list's entry for a run, as the API sends it. */
export function entry(partial: Record<string, unknown> = {}): ActiveRunEntry {
  return parseActiveRuns([
    {
      id: "run-fix",
      kind: "fix",
      title: "Fixing Instagram feed ad 4:5.html",
      target: { path: AD_PATH },
      status: "running",
      waiting: null,
      currentStep: null,
      place: { kind: "cloud", name: "Otterflo cloud" },
      startedAt: "2026-12-03T09:59:02.000Z",
      costUsd: 0.02,
      agent: { id: "otterflo", name: "Otterflo" },
      startedBy: ALEX,
      canStop: true,
      ...partial,
    },
  ])[0]!;
}

export const card = (partial: Partial<Approval> = {}): Approval => ({
  id: "ap-1",
  runId: "run-fix",
  tool: "write_file",
  title: "Save Instagram feed ad 4:5.html",
  details: "Otterflo wants to save the file.",
  input: {},
  requestedFor: ALEX,
  createdAt: "2026-12-03T09:59:30.000Z",
  status: "pending",
  decision: null,
  message: null,
  decidedAt: null,
  expiresAt: null,
  ...partial,
});

export class FakeStream implements RunStreamLike {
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

/** A runs store whose streams the test drives: `streams.get(runId)`. */
export function storeWithStreams(runs: Record<string, Run> = {}) {
  const streams = new Map<string, FakeStream>();
  const store = new RunsStore({
    apiUrl: "http://api.test",
    api: {
      getRun: vi.fn(async (runId: string) => runs[runId] ?? run({ id: runId })),
      stopRun: vi.fn(async () => {}),
      decideApproval: vi.fn(async () => card()),
    },
    createStream: (options) => {
      const stream = new FakeStream(options);
      streams.set(options.runId, stream);
      return stream;
    },
  });
  return { store, streams };
}

/** A file in the tree, its newest version by `by`. */
export function fileNode(
  id: string,
  path: string,
  by: { userId: string; name: string; agent?: { id: string; name: string } | null; runId?: string | null },
  version = 3,
  updatedAt = "2026-12-03T09:59:50.000Z",
): TreeNode {
  return {
    id,
    parentId: "folder-1",
    rootId: "root-1",
    kind: "file",
    name: path.split("/").at(-1)!,
    path,
    version,
    mediaType: "text/markdown",
    updatedAt,
    updatedBy: { userId: by.userId, name: by.name, agent: by.agent ?? null, runId: by.runId ?? null },
  };
}
