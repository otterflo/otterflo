import { describe, expect, it } from "vitest";
import { applyRunEvents, emptyRunState, type RunState } from "@/features/chats/run-state";
import { parseRunEvent, type RunEvent } from "@/features/chats/run-types";
import { parseActiveRuns } from "@/features/runs/api";
import { IN_FLIGHT, NEEDS_YOU, READY, WORKING } from "../fixtures";
import { inFlightSections, runsByPlace } from "../group";
import { leadsProgress, liveLeads, liveRuns } from "../in-flight-live";
import { parseInFlightRaw } from "../parse";
import { isHiddenHelper } from "../types";

const event = (type: string, data: Record<string, unknown>): RunEvent => {
  const parsed = parseRunEvent(type, data);
  if (!parsed) throw new Error(`${type} didn't parse`);
  return parsed;
};

const sections = inFlightSections(parseInFlightRaw(IN_FLIGHT), { cards: [], runs: [] });
const lead = sections.leads[0]!;
const leadId = lead.run.id!;

describe("In flight, live through the leads' own events", () => {
  it("shows an agent's change as its event has it, before the page is read again", () => {
    const listedAt = Date.parse("2026-12-06T10:00:00.000Z");
    const live = applyRunEvents(emptyRunState(leadId), [
      event("helper.updated", { seq: 30, helper: { ...WORKING, state: "needs_person", waitingFor: { kind: "approval", tool: "git_push" } }, at: "2026-12-06T10:05:00.000Z" }),
      event("run.waiting_helpers", { seq: 31, helpers: ["DEV-13"], until: "all", turn: 1 }),
    ]);
    const states = new Map<string, RunState>([[leadId, live]]);
    const [shown] = liveLeads([lead], listedAt, (id) => states.get(id));
    const row = shown!.helpers.find((each) => !isHiddenHelper(each) && each.helper === "DEV-13");
    expect(row).toMatchObject({ state: "needs_person", waitingFor: { kind: "approval", tool: "git_push" } });
    expect(shown!.run.status).toBe("waiting_helpers");
    // An event older than the page's read changes nothing.
    const [older] = liveLeads([lead], Date.parse("2026-12-06T11:00:00.000Z"), (id) => states.get(id));
    expect(older!.helpers.find((each) => !isHiddenHelper(each) && each.helper === "DEV-13")).not.toMatchObject({ state: "needs_person" });
    // A lead this tab hasn't read yet stays as the page has it.
    expect(liveLeads([lead], listedAt, () => null)[0]).toBe(lead);
  });

  it("reads the page again when the leads' events move", () => {
    const states = new Map<string, RunState>();
    expect(leadsProgress([lead], (id) => states.get(id))).toBe(0);
    states.set(leadId, applyRunEvents(emptyRunState(leadId), [event("helper.started", { seq: 4, helper: READY }), event("helper.ended", { seq: 9, helper: NEEDS_YOU, result: null })]));
    expect(leadsProgress([lead], (id) => states.get(id))).toBe(9);
  });

  it("keeps Working to runs at work: one that ended here leaves, a waiting lead goes to Agents at work", () => {
    const runs = parseActiveRuns([
      { id: "run-a", kind: "task", title: "Pricing table component", target: { taskId: "DEV-13" }, status: "running", place: { kind: "cloud", name: "Otterflo cloud" }, agent: { id: "opencode", name: "OpenCode" }, startedBy: { userId: "u-alex", name: "Alex Morgan" } },
      { id: "run-b", kind: "task", title: "Plan comparison copy", target: { taskId: "DEV-14" }, status: "running", place: { kind: "mac", name: "Alex's MacBook Pro" }, agent: { id: "claude-code", name: "Claude Code" }, startedBy: { userId: "u-alex", name: "Alex Morgan" } },
      { id: "run-lead", kind: "chat", title: "Rebuild the pricing page", target: { chatId: "c1" }, status: "waiting_helpers", helpers: { going: 2, total: 3 }, place: { kind: "cloud", name: "Otterflo cloud" }, agent: { id: "claude-code", name: "Claude Code" }, startedBy: { userId: "u-alex", name: "Alex Morgan" } },
    ]);
    const states = new Map<string, RunState>([
      ["run-a", applyRunEvents(emptyRunState("run-a"), [event("run.finished", { seq: 3, status: "finished", summary: "Done.", usage: null, changedFiles: [], conflicts: [] })])],
      [
        "run-b",
        applyRunEvents(emptyRunState("run-b"), [
          event("step.started", { seq: 1, stepId: "s1", tool: { name: "write_file", server: "otterflo" }, title: "Save copy.md" }),
          event("approval.requested", { seq: 2, approval: { id: "ap-1", runId: "run-b", tool: "write_file", title: "Save copy.md", requestedFor: { userId: "u-alex", name: "Alex Morgan" }, createdAt: "2026-12-06T10:00:00.000Z", status: "pending" } }),
        ]),
      ],
    ]);
    const working = liveRuns(runs, (id) => states.get(id), "u-alex");
    expect(working.map((run) => [run.id, run.status, run.waiting?.label ?? null])).toEqual([["run-b", "waiting_approval", "Save copy.md"]]);
    expect(runsByPlace(working).map((group) => [group.name, group.count])).toEqual([["Alex's MacBook Pro", 1]]);
  });
});
