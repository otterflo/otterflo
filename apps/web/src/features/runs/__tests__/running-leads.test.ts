import { describe, expect, it } from "vitest";
import { NEEDS_YOU, READY, WORKING } from "@/features/swarms/fixtures";
import { parseActiveRuns } from "../api";
import { isStill, leadWaitLine, runningBadge, runningItemKind, runningRows, runningSummary } from "../running";
import { runningLabel } from "../running-popover";
import { ALEX, entry, run, storeWithStreams } from "./helpers";

/* A lead waiting for the agents it started, in the Running list (contracts/agent-runs.md, "How a run shows"). */

const LEAD = run({ id: "run-lead", kind: "chat", chatId: "chat-1", agent: { id: "claude-code", name: "Claude Code", harness: "claude-code" }, path: null });
const leadEntry = (partial: Record<string, unknown> = {}) =>
  entry({ id: "run-lead", kind: "chat", title: "Rebuild the pricing page", target: { chatId: "chat-1" }, agent: { id: "claude-code", name: "Claude Code" }, ...partial });

describe("a lead waiting for its agents in the Running list", () => {
  it("reads the list's new status and counts, and nothing it can't trust", () => {
    expect(leadEntry({ status: "waiting_helpers", helpers: { going: 2, total: 3 } })).toMatchObject({ status: "waiting_helpers", helpers: { going: 2, total: 3 } });
    expect(leadEntry({ helpers: { going: 9, total: 3 } }).helpers).toEqual({ going: 3, total: 3 });
    expect(leadEntry({ helpers: { going: 1, total: 0 } }).helpers).toBeNull();
    // A server from before waiting leads were listed sends no counts.
    expect(parseActiveRuns([{ id: "r", kind: "chat", status: "running" }])[0]!.helpers).toBeNull();
  });

  it("stays listed while it waits, says how many agents go, and leaves the badge's count to them", () => {
    const rows = runningRows(
      [leadEntry({ status: "waiting_helpers", helpers: { going: 2, total: 3 }, currentStep: "Started 3 agents" }), entry({ id: "run-13", kind: "task", title: "Pricing table component", target: { taskId: "DEV-13" } })],
      () => null,
      ALEX.userId,
    );
    const [lead] = rows.filter((row) => row.id === "run-lead");
    expect(lead).toMatchObject({ status: "waiting_helpers", step: null, waiting: null, agents: { going: 2, total: 3 } });
    expect(leadWaitLine(lead!)).toBe("Waiting for 2 of 3 subagents");
    const summary = runningSummary(rows);
    expect(summary).toEqual({ running: 1, waiting: 0, leads: 1 });
    expect(runningBadge(summary)).toMatchObject({ count: 1, text: "1" });
    expect(runningLabel(summary)).toBe("1 agent at work, 1 waits for the subagents it started");
    // A lead alone still shows the item (its agents may be out of this person's sight).
    expect(runningItemKind(runningSummary(rows.filter((row) => row.id === "run-lead")))).toBe("running");
    expect(runningBadge(runningSummary(rows.filter((row) => row.id === "run-lead")))).toBeNull();
  });

  it("moves live: parks, its agents' counts change, it is woken, then it ends", () => {
    const { store, streams } = storeWithStreams({ "run-lead": LEAD });
    const entries = [leadEntry({ helpers: { going: 2, total: 2 } })];
    const rows = () => runningRows(entries, (id) => store.getRun(id), ALEX.userId);
    const release = store.watch("run-lead");
    const stream = streams.get("run-lead")!;
    stream.emit("run.started", { run: LEAD });
    stream.emit("helper.started", { helper: WORKING });
    stream.emit("helper.started", { helper: NEEDS_YOU });
    stream.emit("run.waiting_helpers", { helpers: ["DEV-13", "DEV-14"], until: "all", turn: 1 });
    expect(rows()[0]).toMatchObject({ status: "waiting_helpers", step: null, agents: { going: 2, total: 2 } });
    expect(leadWaitLine(rows()[0]!)).toBe("Waiting for 2 of 2 subagents");

    stream.emit("helper.ended", { helper: { ...WORKING, state: "finished", review: READY.review }, result: { status: "finished", summary: "Built it.", changedFiles: [], conflicts: [] } });
    expect(leadWaitLine(rows()[0]!)).toBe("Waiting for 1 of 2 subagents");

    stream.emit("run.woken", { reason: "helpers", helpers: [{ ...NEEDS_YOU, state: "finished", review: READY.review }], turn: 2 });
    expect(rows()[0]).toMatchObject({ status: "queued", agents: { going: 0, total: 2 } });
    expect(leadWaitLine(rows()[0]!)).toBeNull();

    stream.emit("run.finished", { status: "finished", summary: "Combined them.", usage: { inputTokens: 1, outputTokens: 1, costCents: 1 }, changedFiles: [], conflicts: [] });
    expect(rows()).toEqual([]);
    release();
  });

  it("lies still once all its agents have ended, unless it asks the person something itself", () => {
    const parked = { status: "waiting_helpers", waiting: null } as const;
    expect(isStill({ ...parked, agents: { going: 1, total: 3 } })).toBe(false);
    expect(isStill({ ...parked, agents: { going: 0, total: 3 } })).toBe(true);
    expect(isStill({ ...parked, agents: null })).toBe(true);
    expect(isStill({ ...parked, agents: null, waiting: { kind: "approval", label: "Publish the page?" } })).toBe(false);
  });

  it("keeps a lead's own card for the person, and never a place to choose while it waits", () => {
    const [asked] = runningRows([leadEntry({ status: "waiting_helpers", waiting: { kind: "approval", label: "Publish the page?" } })], () => null, ALEX.userId);
    expect(asked).toMatchObject({ status: "waiting_helpers", waiting: { kind: "approval", label: "Publish the page?" } });
    const [placed] = runningRows([leadEntry({ status: "waiting_helpers", waiting: { kind: "place", label: "Choose where it runs" } })], () => null, ALEX.userId);
    expect(placed!.waiting).toBeNull();
    expect(leadWaitLine({ status: "waiting_helpers", agents: null })).toBe("Waiting for its subagents");
  });
});
