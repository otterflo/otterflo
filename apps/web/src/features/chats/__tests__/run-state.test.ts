import { describe, expect, it } from "vitest";
import {
  applyRunEvent,
  applyRunEvents,
  emptyRunState,
  hasText,
  isRunActive,
  pendingApprovalFor,
  runEndParts,
  withApprovalAnswer,
  withRun,
  type RunState,
} from "../run-state";
import { parseRunEvent, type Approval, type Run, type RunEvent } from "../run-types";

const alex = { userId: "u_alex", name: "Alex Morgan" };

function run(partial: Partial<Run> = {}): Run {
  return {
    id: "run-1",
    workspaceId: "ws",
    kind: "chat",
    chatId: "chat-1",
    taskId: null,
    agent: { id: "otterflo", name: "Otterflo", harness: "otterflo" },
    model: { provider: "anthropic", id: "claude-sonnet-5-5" },
    startedBy: alex,
    status: "running",
    mode: "ask_before_changes",
    budget: { maxCostCents: 500, maxMinutes: 30 },
    usage: { inputTokens: 0, outputTokens: 0, costCents: 0 },
    sandbox: null,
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

function approval(partial: Partial<Approval> = {}): Approval {
  return {
    id: "ap-1",
    runId: "run-1",
    tool: "write_file",
    title: "Save plan.md",
    details: "Otterflo wants to save /Marketing/plan.md.",
    input: { path: "/Marketing/plan.md", content: "# Plan" },
    requestedFor: alex,
    createdAt: "2026-11-22T09:00:05.000Z",
    status: "pending",
    decision: null,
    message: null,
    decidedAt: null,
    expiresAt: null,
    ...partial,
  };
}

/** Events as the stream parses them, numbered in order. */
function events(...items: Array<[string, Record<string, unknown>]>): RunEvent[] {
  return items.map(([type, data], index) => {
    const event = parseRunEvent(type, { seq: index + 1, ...data });
    if (!event) throw new Error(`Bad event ${type}`);
    return event;
  });
}

const replay = (...items: Array<[string, Record<string, unknown>]>): RunState => applyRunEvents(emptyRunState("run-1"), events(...items));

describe("run events reducer", () => {
  it("streams text, groups tool steps and ends with the summary, files and usage", () => {
    const state = replay(
      ["run.started", { run: run({ status: "running" }) }],
      ["message.delta", { text: "Let me " }],
      ["message.delta", { text: "look." }],
      ["step.started", { stepId: "s1", tool: { name: "read_file", server: "otterflo" }, title: "Read Q4 roadmap.md" }],
      ["step.started", { stepId: "s2", tool: { name: "write_file", server: "otterflo" }, title: "Save launch-plan.md" }],
      ["step.finished", { stepId: "s1", status: "ok", summary: "Version 3" }],
      ["step.finished", { stepId: "s2", status: "ok", summary: "Saved version 4" }],
      ["message.delta", { text: "Done: the plan is in." }],
      ["message.completed", { messageId: "m-1", text: "Let me look.Done: the plan is in." }],
      [
        "run.finished",
        {
          status: "finished",
          summary: "Done: the plan is in.",
          usage: { inputTokens: 1200, outputTokens: 40, costCents: 1.5 },
          changedFiles: ["/Marketing/launch-plan.md"],
          conflicts: [],
        },
      ],
    );
    expect(state.blocks.map((block) => block.kind)).toEqual(["text", "steps", "text"]);
    expect(state.blocks[0]).toMatchObject({ text: "Let me look.", completed: true });
    expect(state.blocks[1]).toMatchObject({
      steps: [
        { stepId: "s1", title: "Read Q4 roadmap.md", status: "ok", summary: "Version 3" },
        { stepId: "s2", title: "Save launch-plan.md", status: "ok", summary: "Saved version 4" },
      ],
    });
    expect(state.blocks[2]).toMatchObject({ text: "Done: the plan is in.", completed: true, messageId: "m-1" });
    expect(state).toMatchObject({
      status: "finished",
      ended: true,
      lastSeq: 10,
      changedFiles: ["/Marketing/launch-plan.md"],
      usage: { inputTokens: 1200, outputTokens: 40, costCents: 1.5 },
    });
    expect(isRunActive(state)).toBe(false);
    expect(hasText(state)).toBe(true);
  });

  it("ignores events it has applied already, so a reconnect can replay safely", () => {
    const all = events(["message.delta", { text: "Hello" }], ["message.delta", { text: " there" }]);
    const once = applyRunEvents(emptyRunState("run-1"), all);
    const twice = applyRunEvents(once, all);
    expect(twice).toBe(once);
    expect(twice.blocks[0]).toMatchObject({ text: "Hello there" });
  });

  it("keeps a message that arrived without deltas", () => {
    const state = replay(["message.completed", { messageId: "m-1", text: "All done." }]);
    expect(state.blocks).toEqual([{ kind: "text", key: "text-1", text: "All done.", completed: true, messageId: "m-1" }]);
  });

  it("waits on an approval, marks the step it holds, then carries on when it is allowed", () => {
    let state = replay(
      ["run.started", { run: run() }],
      ["step.started", { stepId: "s1", tool: { name: "write_file", server: "otterflo" }, title: "Save plan.md" }],
      ["message.completed", { messageId: "m-1", text: "I'll save the plan." }],
      ["approval.requested", { approval: approval() }],
    );
    expect(state.status).toBe("waiting_approval");
    expect(state.stepApproval).toEqual({ s1: "ap-1" });
    expect(pendingApprovalFor(state, "u_alex")?.id).toBe("ap-1");
    expect(pendingApprovalFor(state, "u_sam")).toBeNull();

    state = applyRunEvent(state, parseRunEvent("approval.resolved", { seq: 5, approvalId: "ap-1", status: "allowed", decision: "allow_once", by: alex })!);
    expect(state.status).toBe("running");
    expect(state.approvals["ap-1"]).toMatchObject({ status: "allowed", decision: "allow_once" });
    expect(state.decidedBy["ap-1"]).toEqual(alex);
    expect(pendingApprovalFor(state, "u_alex")).toBeNull();
  });

  it("shows an expired approval as expired, with nobody who answered", () => {
    const state = replay(
      ["approval.requested", { approval: approval({ expiresAt: "2026-11-22T09:05:05.000Z" }) }],
      ["approval.resolved", { approvalId: "ap-1", status: "expired", decision: null, by: null }],
    );
    expect(state.approvals["ap-1"]?.status).toBe("expired");
    expect(state.decidedBy["ap-1"]).toBeNull();
  });

  it("stops: who stopped it shows at once, open approvals are canceled and running steps interrupted", () => {
    let state = replay(
      ["run.started", { run: run() }],
      ["step.started", { stepId: "s1", tool: { name: "shell", server: "sandbox" }, title: "Run pnpm test" }],
      ["approval.requested", { approval: approval({ tool: "shell", title: "Run pnpm test" }) }],
      ["run.stopped", { by: alex }],
    );
    expect(state.status).toBe("stopped");
    expect(state.stoppedBy).toEqual(alex);
    expect(state.approvals["ap-1"]?.status).toBe("canceled");
    expect(isRunActive(state)).toBe(false);
    expect(state.ended).toBe(false);

    state = applyRunEvent(state, {
      type: "run.finished",
      seq: 5,
      status: "stopped",
      summary: "Stopped before it finished.",
      usage: null,
      changedFiles: [],
      conflicts: [],
    });
    expect(state).toMatchObject({ status: "stopped", ended: true, summary: "Stopped before it finished." });
    expect(state.blocks[0]).toMatchObject({ kind: "steps", steps: [{ stepId: "s1", status: "interrupted" }] });
  });

  it("keeps what a failed run got done, and shows it like a finished run's", () => {
    const ended = {
      summary: "Saved plan.md. brief.md wasn't saved.",
      usage: { inputTokens: 1200, outputTokens: 300, costCents: 2 },
      changedFiles: ["/General/plan.md"],
      conflicts: ["/General/brief.md"],
    };
    const started = run({ startedAt: "2026-11-22T09:00:00.000Z", finishedAt: "2026-11-22T09:02:00.000Z" });
    const failed = replay(["run.started", { run: started }], ["run.failed", { error: "The model stopped answering.", ...ended }]);
    expect(failed).toMatchObject({ status: "failed", ended: true, ...ended });

    const finished = replay(["run.started", { run: started }], ["run.finished", { status: "finished", ...ended }]);
    const { error, ...parts } = runEndParts(failed)!;
    expect(error).toBe("The model stopped answering.");
    expect(parts).toEqual({ ...runEndParts(finished)!, error: undefined, stopped: false });
    expect(parts).toMatchObject({
      summary: ended.summary,
      changedFiles: ["/General/plan.md"],
      conflicts: ["/General/brief.md"],
      usage: "1,500 tokens · $0.02 · 2 min",
    });
  });

  it("stays stopped when the stop ends the run with run.failed, as the API keeps it", () => {
    const aborted = { error: "Claude Code stopped: the run was aborted.", changedFiles: ["/General/plan.md"], usage: { inputTokens: 900, outputTokens: 100, costCents: 1 } };
    // Someone stopped it (`run.stopped`), then the harness's abort ends the run.
    const stopped = replay(["run.started", { run: run() }], ["run.stopped", { by: alex }], ["run.failed", aborted]);
    expect(stopped).toMatchObject({ status: "stopped", ended: true, stoppedBy: alex, changedFiles: ["/General/plan.md"] });
    expect(runEndParts(stopped)).toMatchObject({ error: null, stopped: true, changedFiles: ["/General/plan.md"] });
    expect(isRunActive(stopped)).toBe(false);

    // Stop pressed here, and the run ends before `run.stopped` arrives.
    const pressed: RunState = { ...replay(["run.started", { run: run() }]), stopping: true };
    expect(applyRunEvent(pressed, parseRunEvent("run.failed", { seq: 2, ...aborted })!).status).toBe("stopped");

    // A run the API already shows stopped (loaded, then streamed from there).
    const loaded = withRun(emptyRunState("run-1"), run({ status: "stopped" }));
    expect(applyRunEvents(loaded, events(["run.failed", aborted])).status).toBe("stopped");
    expect(applyRunEvents(loaded, events(["run.finished", { status: "finished", summary: null, usage: null, changedFiles: [], conflicts: [] }])).status).toBe(
      "stopped",
    );

    // Nobody stopped it: it failed.
    expect(replay(["run.started", { run: run() }], ["run.failed", aborted]).status).toBe("failed");
  });

  it("fails with the runner's reason", () => {
    const state = replay(
      ["run.started", { run: run() }],
      ["run.failed", { error: "There is no Anthropic key for this workspace. An owner or admin can add Anthropic under model providers." }],
    );
    expect(state.status).toBe("failed");
    expect(state.error).toMatch(/no Anthropic key/);
    expect(state.ended).toBe(true);
  });

  it("shows parts of a shared chat the reader can't open as hidden, never as errors", () => {
    const state = replay(
      ["step.started", { stepId: "s1", hidden: true, source: "Customer data" }],
      ["step.finished", { stepId: "s1", hidden: true }],
      ["message.delta", { hidden: true, sources: ["Customer data"] }],
      ["message.completed", { hidden: true, sources: ["Customer data", "Sales"] }],
    );
    expect(state.blocks[0]).toMatchObject({ kind: "steps", steps: [{ stepId: "s1", hidden: "Customer data", status: "ok" }] });
    expect(state.blocks[1]).toMatchObject({ kind: "text", text: "", completed: true, hidden: ["Customer data", "Sales"] });
    expect(hasText(state)).toBe(false);
  });

  it("lets the run's own record fill gaps without moving the status backwards", () => {
    const stopped = replay(["run.stopped", { by: alex }]);
    expect(withRun(stopped, run({ status: "running" })).status).toBe("stopped");

    const fresh = withRun(emptyRunState("run-1"), run({ status: "queued" }));
    expect(fresh.status).toBe("queued");

    const hidden = withRun({ ...emptyRunState("run-1"), hidden: true }, run({ status: "finished", contentHidden: true, usage: { inputTokens: 5, outputTokens: 5, costCents: 3 } }));
    expect(hidden).toMatchObject({ status: "finished", ended: true, hidden: true, usage: { costCents: 3 } });
  });

  it("settles a card as soon as the API takes the answer", () => {
    const waiting = replay(["run.started", { run: run() }], ["approval.requested", { approval: approval() }]);
    const answered = withApprovalAnswer(waiting, approval({ status: "denied", decision: "deny", message: "Not this file" }), alex);
    expect(answered.status).toBe("running");
    expect(answered.approvals["ap-1"]).toMatchObject({ status: "denied", message: "Not this file" });
    expect(answered.decidedBy["ap-1"]).toEqual(alex);
  });
});

describe("an image's step (contracts/model-routing.md, \"Images\")", () => {
  const image = (stepId: string, saveTo?: string): [string, Record<string, unknown>] => [
    "step.started",
    { stepId, tool: { name: "generate_image", server: "otterflo" }, title: "Generate image", input: { prompt: "A cover", ...(saveTo ? { saveTo } : {}) } },
  ];
  const done = (path: string, mediaType = "image/png"): [string, Record<string, unknown>] => [
    "action.done",
    { tool: "generate_image", text: `Generated ${path.split("/").at(-1)}`, path, undo: null, image: { nodeId: "6f9b1a2c-3d4e-4f50-8a6b-7c8d9e0f1a2b", mediaType, size: 10 } },
  ];
  const stepsOf = (state: RunState) => state.blocks.flatMap((block) => (block.kind === "steps" ? block.steps : []));

  it("is named for the file it saved, a JPEG beside its saveTo or another place, never what saveTo asked", () => {
    const state = replay(image("s1", "/Marketing/hero.png"), done("/Marketing/hero 2.jpg", "image/jpeg"), ["step.finished", { stepId: "s1", status: "ok", summary: "Done" }]);
    expect(stepsOf(state)[0]!.saved).toEqual({ path: "/Marketing/hero 2.jpg", mediaType: "image/jpeg" });
    // Kept elsewhere when saveTo couldn't take it: the place it went.
    const moved = replay(image("s1", "/Finance/cover.png"), done("/Marketing/Projects/Spring launch/Image 2026-12-09 at 18.42.07.png"));
    expect(stepsOf(moved)[0]!.saved?.path).toBe("/Marketing/Projects/Spring launch/Image 2026-12-09 at 18.42.07.png");
  });

  it("pairs each image with its own step when several run at once", () => {
    const state = replay(image("s1", "/Marketing/a.png"), image("s2", "/Marketing/b.png"), done("/Marketing/b.png"), done("/Marketing/a.png"));
    expect(stepsOf(state).map((step) => step.saved?.path)).toEqual(["/Marketing/a.png", "/Marketing/b.png"]);
  });

  it("leaves a step whose image wasn't saved as it is", () => {
    const state = replay(image("s1", "/Marketing/hero.png"), ["step.finished", { stepId: "s1", status: "error", summary: "Blocked." }]);
    expect(stepsOf(state)[0]!.saved).toBeUndefined();
  });
});
