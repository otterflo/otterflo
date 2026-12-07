import { describe, expect, it } from "vitest";
import { workingWord } from "@/features/chats/working-words";
import {
  goingRun,
  canResume,
  canTakeOver,
  deliveryStatus,
  filterRoutines,
  firingLine,
  firingOutcome,
  firingTabCounts,
  folderRelative,
  formatBytes,
  lastRunOutcome,
  nextRunLabel,
  NO_FILTER,
  pausedText,
  routineCounts,
  routineGroups,
  rowTime,
  runClock,
  runResult,
  runsTodayTone,
  whenLabel,
} from "../display";
import type { Firing, Routine } from "../types";
import type { Run } from "@/features/tasks/types";

const base = {
  id: "r",
  workspaceId: "ws",
  description: "",
  folder: { teamId: "dev", projectId: null, name: "Development", path: "/Development" },
  owner: { userId: "u1", name: "Alex Morgan" },
  agent: { id: "otterflo", name: "Otterflo agent", model: { provider: "anthropic", id: "claude-haiku-5-5" } },
  mode: "ask_before_changes",
  budget: { maxCostCents: null, maxMinutes: null },
  instruction: "x",
  action: { kind: "chat" },
  triggers: [{ id: "s1", kind: "schedule", cron: "0 8 * * 1-5", timeZone: "Europe/London", nextAt: null }],
  limits: { maxLanesAtOnce: 3, maxRunsPerDay: 24 },
  lanes: [],
  keeper: null,
  combinedInto: null,
  state: "active",
  pausedReason: null,
  pausedAt: null,
  pausedBy: null,
  runsToday: 0,
  nextRunAt: null,
  lastFiring: null,
  canEdit: true,
  canManage: true,
  createdAt: "2026-11-02T09:00:00.000Z",
  updatedAt: "2026-11-02T09:00:00.000Z",
} satisfies Omit<Routine, "name">;

const routine = (patch: Partial<Routine> & { name: string }): Routine => ({ ...base, ...patch }) as Routine;

const firing = (patch: Partial<Firing>): Firing => ({
  id: "f",
  routineId: "r",
  trigger: { id: "s1", kind: "schedule" },
  scheduledFor: null,
  receivedAt: "2026-11-23T08:00:00.000Z",
  status: "started",
  reason: null,
  error: null,
  run: null,
  summary: "Schedule, Monday 23 November 08:00 (Europe/London)",
  changes: null,
  total: null,
  payload: null,
  by: null,
  createdAt: "2026-11-23T08:00:00.000Z",
  ...patch,
});

// Local times, so the labels read the same in any time zone the tests run in.
const now = new Date(2026, 10, 23, 10, 0);
const at = (day: number, hour: number, minute = 0) => new Date(2026, 10, day, hour, minute).toISOString();

describe("the list", () => {
  const list = [
    routine({ name: "Flaky test sweep", runsToday: 22 }),
    routine({ name: "Metrics digest", state: "paused", pausedReason: "failures" }),
    routine({ name: "Changelog draft", owner: { userId: "u2", name: "Mia Carter" }, folder: { ...base.folder, teamId: "mkt" }, action: { kind: "task", title: "t", description: "", status: "todo" } }),
  ];

  it("groups active and paused, by name", () => {
    const groups = routineGroups(list);
    expect(groups.active.map((item) => item.name)).toEqual(["Changelog draft", "Flaky test sweep"]);
    expect(groups.paused.map((item) => item.name)).toEqual(["Metrics digest"]);
  });

  it("counts for the side panel", () => {
    const counts = routineCounts(list, "u1");
    expect(counts).toMatchObject({ yours: 2, paused: 1, runsToday: 22 });
    expect(counts.byTeam.get("dev")).toBe(2);
    expect(counts.byTeam.get("mkt")).toBe(1);
  });

  it("filters", () => {
    expect(filterRoutines(list, { ...NO_FILTER, action: "task" }, "u1").map((item) => item.name)).toEqual(["Changelog draft"]);
    expect(filterRoutines(list, { ...NO_FILTER, mine: true }, "u1")).toHaveLength(2);
    expect(filterRoutines(list, { ...NO_FILTER, triggers: ["webhook"] }, "u1")).toHaveLength(0);
  });

  it("says when it runs next", () => {
    expect(nextRunLabel(routine({ name: "a", nextRunAt: at(24, 8) }), now)).toBe("Tomorrow 8:00");
    expect(nextRunLabel(routine({ name: "a", nextRunAt: at(23, 16) }), now)).toBe("Today 16:00");
    expect(nextRunLabel(routine({ name: "a", nextRunAt: at(26, 8) }), now)).toBe("Thu 8:00");
    expect(nextRunLabel(routine({ name: "a", state: "paused", nextRunAt: null }), now)).toBe("Paused");
    expect(nextRunLabel(routine({ name: "a", triggers: [{ id: "e", kind: "event", on: ["file.updated"], path: null, status: null }] }), now)).toBe("On change");
    expect(nextRunLabel(routine({ name: "a", triggers: [{ id: "w", kind: "webhook", hookId: "h", url: "u" }] }), now)).toBe("On delivery");
    expect(whenLabel(at(19, 9), now)).toBe("Nov 19");
  });

  it("says how the last run went", () => {
    const last = { id: "f", kind: "schedule" as const, status: "started" as const, reason: null, at: at(23, 8, 2), runId: "run" };
    const run = { status: "finished", startedAt: at(23, 8, 2), createdAt: at(23, 8, 2), finishedAt: at(23, 8, 4) } as const;
    expect(lastRunOutcome(last, run, now)).toMatchObject({ tone: "success", label: "Done · today 8:02" });
    expect(lastRunOutcome(last, { ...run, status: "running", finishedAt: null, startedAt: new Date(now.getTime() - 130_000).toISOString() }, now)).toMatchObject({
      tone: "agent",
      label: "Running · 2m 10s",
      running: true,
    });
    expect(lastRunOutcome({ ...last, status: "skipped", reason: "still_running" }, null, now)).toMatchObject({ label: "Skipped · still running" });
    expect(lastRunOutcome({ ...last, status: "failed_to_start" }, null, now)).toMatchObject({ tone: "destructive", label: "Failed · today 8:02" });
    expect(lastRunOutcome(last, { ...run, status: "failed" }, now)).toMatchObject({ tone: "destructive" });
    // A run the reader can't see.
    expect(lastRunOutcome(last, null, now)).toMatchObject({ label: "Started · today 8:02" });
    expect(lastRunOutcome(null, null, now)).toMatchObject({ label: "Never ran" });
    expect(runsTodayTone(22, 24)).toBe("warning");
    expect(runsTodayTone(3, 24)).toBe("normal");
    expect(runsTodayTone(24, 24)).toBe("full");
  });
});

describe("firings", () => {
  const owner = routine({ name: "Morning brief" });

  it("say what fired them", () => {
    expect(firingLine(firing({}), owner)).toBe("Weekdays at 8:00, London");
    expect(
      firingLine(
        firing({ trigger: { id: "e", kind: "event" }, changes: [{ kind: "file.updated", path: "/Development/incidents/INC-311.md", by: null, at: "x" }], total: 1, summary: "1 change in /Development" }),
        owner,
      ),
    ).toBe("incidents/INC-311.md changed");
    expect(
      firingLine(
        firing({ trigger: { id: "e", kind: "event" }, changes: [{ kind: "task.status_changed", path: "/Development/tasks/DEV-219.md", taskId: "DEV-219", title: "Faster CSV export", to: "done", by: null, at: "x" }], total: 1 }),
        owner,
      ),
    ).toBe("DEV-219 Faster CSV export moved to Done");
    expect(firingLine(firing({ trigger: { id: "e", kind: "event" }, summary: "3 changes in /Development", total: 3, changes: [] }), owner)).toBe("3 changes in /Development");
    expect(firingLine(firing({ trigger: { id: null, kind: "manual" }, by: { userId: "u1", name: "Alex Morgan" } }), owner)).toBe("Run now by Alex Morgan");
    expect(firingLine(firing({ trigger: { id: "w", kind: "webhook" }, summary: "Webhook, 1.2 KB" }), owner)).toBe("Webhook, 1.2 KB");
    expect(folderRelative("/development/x.md", "/Development")).toBe("x.md");
  });

  it("say how they went", () => {
    expect(firingOutcome(firing({ run: { id: "r", status: "running" } }))).toEqual({ tone: "agent", label: "Started · running" });
    // Waiting for the person: it keeps its sea, its words turn amber.
    expect(firingOutcome(firing({ run: { id: "r", status: "waiting_approval" } }))).toEqual({ tone: "waiting", label: "Started · waiting for you" });
    expect(firingOutcome(firing({ run: { id: "r", status: "finished" } }))).toEqual({ tone: "success", label: "Started" });
    expect(firingOutcome(firing({ status: "skipped", reason: "missed" }))).toEqual({ tone: "muted", label: "Skipped · missed while offline" });
    expect(firingOutcome(firing({ status: "skipped", reason: "paused" }))).toEqual({ tone: "warning", label: "Skipped · paused" });
    expect(firingOutcome(firing({ status: "failed_to_start", error: "runner busy" }))).toEqual({ tone: "destructive", label: "Failed to start · runner busy" });
  });

  it("count the tabs", () => {
    const counts = firingTabCounts([
      firing({}),
      firing({ status: "skipped", reason: "still_running" }),
      firing({ status: "failed_to_start" }),
      firing({ run: { id: "r", status: "failed" } }),
    ]);
    expect(counts).toEqual({ all: 4, started: 1, skipped: 1, failed: 2 });
  });

  it("show webhook deliveries' answers and sizes", () => {
    expect(deliveryStatus({ status: "skipped", reason: "daily_limit" })).toBe(429);
    expect(deliveryStatus({ status: "started", reason: null })).toBe(202);
    expect(formatBytes(120)).toBe("120 bytes");
    expect(formatBytes(2458)).toBe("2.4 KB");
    expect(formatBytes(310 * 1024)).toBe("310 KB");
  });

  it("time runs and rows", () => {
    expect(runClock(42_000)).toBe("0:42");
    expect(runClock(124_000)).toBe("2:04");
    expect(runClock(3_730_000)).toBe("1:02:10");
    expect(rowTime(at(23, 9, 41), now)).toBe("Today 9:41");
    expect(rowTime(at(22, 17, 5), now)).toBe("Sun 22, 17:05");
    expect(runResult({ id: "run-1", kind: "chat", status: "finished", error: null })).toEqual({ tone: "success", label: "Posted in chat" });
    expect(runResult({ id: "run-1", kind: "task", status: "waiting_approval", error: null })).toEqual({ tone: "waiting", label: "Waiting for you" });
    expect(runResult({ id: "run-1", kind: "task", status: "finished", error: null })).toEqual({ tone: "success", label: "In review" });
    expect(runResult({ id: "run-1", kind: "chat", status: "failed", error: "GitHub sign-in expired\nmore" })).toEqual({ tone: "destructive", label: "GitHub sign-in expired" });
    // A task run at work says its otter word, which screen readers hear as "Working"; a chat run's is in its chat.
    expect(runResult({ id: "run-1", kind: "task", status: "running", error: null })).toEqual({ tone: "agent", label: workingWord("run-1"), spoken: "Working" });
    expect(runResult({ id: "run-1", kind: "chat", status: "running", error: null })).toEqual({ tone: "agent", label: "Watch in chat" });
  });
});

describe("paused routines", () => {
  const viewer = { userId: "u1" };
  it("say why", () => {
    expect(pausedText(routine({ name: "a", pausedReason: "failures" }), viewer, "Acme").title).toBe("Paused after 3 failed runs in a row");
    expect(pausedText(routine({ name: "a", pausedReason: "owner_left", owner: { userId: "u9", name: "Charlie Grant" } }), viewer, "Acme")).toEqual({
      title: "Paused because its owner left",
      chip: "Charlie Grant left Acme",
    });
    expect(pausedText(routine({ name: "a", pausedReason: "manual", pausedBy: { userId: "u1", name: "Alex Morgan" } }), viewer, "Acme").title).toBe("Paused by you");
    expect(pausedText(routine({ name: "a", pausedReason: "lost_access" }), viewer, "Acme").title).toBe("Paused: you can no longer open /Development");
  });

  it("know who can bring them back", () => {
    expect(canResume(routine({ name: "a", state: "paused", pausedReason: "failures" }))).toBe(true);
    expect(canResume(routine({ name: "a", state: "paused", pausedReason: "owner_left" }))).toBe(false);
    expect(canResume(routine({ name: "a", state: "paused", pausedReason: "manual", canManage: false }))).toBe(false);
    expect(canTakeOver(routine({ name: "a" }), { userId: "u2", role: "admin" })).toBe(true);
    expect(canTakeOver(routine({ name: "a" }), { userId: "u1", role: "owner" })).toBe(false);
    expect(canTakeOver(routine({ name: "a" }), { userId: "u2", role: "member" })).toBe(false);
  });
});

describe("the header's run", () => {
  const run = (id: string, status: string) => ({ id, status }) as unknown as Run;

  it("never shows a run as running once the page read it ended", () => {
    // The active-runs list still has it; its own read says it stopped.
    const stale = run("r-1", "running");
    expect(goingRun(stale, [], new Map([["r-1", run("r-1", "stopped")]]))).toBeNull();
    expect(goingRun(stale, [run("r-1", "stopped")], new Map([["r-1", run("r-1", "stopped")]]))).toBeNull();
  });

  it("shows the active run, read fresh, else the newest active firing run", () => {
    expect(goingRun(run("r-1", "queued"), [], new Map([["r-1", run("r-1", "running")]]))?.status).toBe("running");
    expect(goingRun(null, [undefined, run("r-2", "waiting_approval"), run("r-3", "running")], new Map())?.id).toBe("r-2");
    expect(goingRun(null, [run("r-4", "finished")], new Map())).toBeNull();
  });
});
