import { describe, expect, it } from "vitest";
import {
  canResume,
  canTakeOver,
  deliveryStatus,
  firingLine,
  folderRelative,
  formatBytes,
  pausedText,
  routineGroups,
  routinesByTeam,
  rowTime,
  standing,
  waitingFor,
  whenLabel,
} from "../display";
import type { Firing, LastFiring, LastRun, Routine } from "../types";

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

  it("reads numbers in names as numbers, and doesn't mind capitals", () => {
    const names = ["Report 10", "report 9", "Agenda"].map((name) => routine({ name }));
    expect(routineGroups(names).active.map((item) => item.name)).toEqual(["Agenda", "report 9", "Report 10"]);
  });

  it("counts them for each team folder, the paused ones too", () => {
    expect([...routinesByTeam(list)]).toEqual([
      ["dev", 2],
      ["mkt", 1],
    ]);
  });

});

describe("starts", () => {
  const owner = routine({ name: "Morning brief" });

  it("say what fired them", () => {
    expect(firingLine(firing({}), owner)).toBe("Every weekday, 8:00 AM London");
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

  it("show webhook deliveries' answers and sizes", () => {
    expect(deliveryStatus({ status: "skipped", reason: "daily_limit" })).toBe(429);
    expect(deliveryStatus({ status: "started", reason: null })).toBe(202);
    expect(formatBytes(120)).toBe("120 bytes");
    expect(formatBytes(2458)).toBe("2.4 KB");
    expect(formatBytes(310 * 1024)).toBe("310 KB");
  });

  it("give a row's time", () => {
    expect(rowTime(at(23, 9, 41), now)).toBe("Today 9:41 AM");
    expect(rowTime(at(22, 17, 5), now)).toBe("Sun 22, 5:05 PM");
    expect(whenLabel(at(23, 16), now, { capital: true })).toBe("Today 4:00 PM");
    expect(whenLabel(at(24, 8), now)).toBe("tomorrow 8:00 AM");
    expect(whenLabel(at(26, 8), now)).toBe("Thu 8:00 AM");
    expect(whenLabel(at(19, 9), now)).toBe("Nov 19");
  });

  it("say who a run waits for", () => {
    const alex = { userId: "u1", name: "Alex Morgan" };
    expect(waitingFor(alex, "u1")).toEqual({ isYours: true, label: "Waiting for you" });
    // Only its owner can answer: nobody else is told that it waits for them.
    expect(waitingFor(alex, "u2")).toEqual({ isYours: false, label: "Waiting for Alex" });
  });
});

describe("how a routine stands", () => {
  const start = (patch: Partial<LastFiring> = {}): LastFiring => ({ id: "f-1", kind: "schedule", status: "started", reason: null, at: at(23, 8, 38), runId: "run-1", ...patch });
  const ran = (status: string, finishedAt: string | null = at(23, 8, 41)): LastRun => ({
    firingId: "f-1",
    at: at(23, 8, 38),
    status,
    finishedAt,
    run: { id: "run-1", status, startedAt: at(23, 8, 38), finishedAt },
    wrote: null,
  });

  it("goes by its newest run, and says when that ended", () => {
    expect(standing({ lastRun: ran("finished"), lastFiring: start() })).toEqual({ kind: "done", at: at(23, 8, 41) });
    expect(standing({ lastRun: ran("failed"), lastFiring: start() })).toEqual({ kind: "failed", at: at(23, 8, 41) });
    expect(standing({ lastRun: ran("stopped"), lastFiring: start() })).toEqual({ kind: "stopped", at: at(23, 8, 41) });
    expect(standing({ lastRun: null, lastFiring: null })).toEqual({ kind: "never" });
  });

  it("doesn't let a skipped start hide the last run", () => {
    expect(standing({ lastRun: ran("finished"), lastFiring: start({ id: "f-2", status: "skipped", reason: "still_running", runId: null }) }).kind).toBe("done");
    // Skipped is all there ever was.
    expect(standing({ lastRun: null, lastFiring: start({ status: "skipped", reason: "missed", runId: null }) }).kind).toBe("never");
  });

  it("is failed when it couldn't start", () => {
    expect(standing({ lastRun: ran("finished", at(22, 8, 41)), lastFiring: start({ id: "f-2", status: "failed_to_start", runId: null }) })).toEqual({ kind: "failed", at: at(23, 8, 38) });
  });

  it("knows a run at work from whoever says it first", () => {
    const going = { id: "run-2", status: "running" as const, startedAt: at(23, 9, 58) };
    // The list of running work is read more often than the routine.
    expect(standing({ lastRun: ran("finished"), lastFiring: start() }, going)).toEqual({ kind: "working", since: at(23, 9, 58) });
    expect(standing({ lastRun: ran("running", null), lastFiring: start() })).toEqual({ kind: "working", since: at(23, 8, 38) });
    expect(standing({ lastRun: null, lastFiring: start({ status: "starting", runId: null }) }).kind).toBe("working");
    expect(standing({ lastRun: ran("waiting_helpers", null), lastFiring: start() }).kind).toBe("working");
    expect(standing({ lastRun: ran("finished"), lastFiring: start() }, { ...going, status: "waiting_approval" }).kind).toBe("waiting");
    // The routine knows that this very run ended.
    expect(standing({ lastRun: ran("finished"), lastFiring: start() }, { ...going, id: "run-1" }).kind).toBe("done");
  });

  it("makes do with an older server's answer", () => {
    expect(standing({ lastFiring: start() })).toEqual({ kind: "done", at: at(23, 8, 38) });
    expect(standing({ lastFiring: null })).toEqual({ kind: "never" });
  });
});

describe("paused routines", () => {
  const viewer = { userId: "u1" };
  it("say why", () => {
    const words = (patch: Partial<Routine>) => pausedText(routine({ name: "a", ...patch }), viewer);
    const quinn = { userId: "u7", name: "Quinn Foster" };
    expect(words({ pausedReason: "failures" })).toEqual({ title: "Paused after 3 failed runs in a row", short: "Paused after 3 failures" });
    expect(words({ pausedReason: "owner_left", owner: quinn })).toEqual({ title: "Paused because its owner left", short: "Its owner left" });
    expect(words({ pausedReason: "manual", pausedBy: quinn })).toEqual({ title: "Paused by Quinn Foster", short: "Paused by Quinn" });
    expect(words({ pausedReason: "manual", pausedBy: { userId: "u1", name: "Alex Morgan" } })).toEqual({ title: "Paused by you", short: "Paused by you" });
    expect(words({ pausedReason: "taken_over", pausedBy: quinn }).short).toBe("Taken over by Quinn");
    expect(words({ pausedReason: "plugin_disconnected" }).short).toBe("An account was disconnected");
    expect(words({ pausedReason: "combined" }).short).toBe("Combined");
    expect(words({ pausedReason: "lost_access" })).toEqual({ title: "Paused: you can no longer open /Development", short: "Lost access" });
    // An older server didn't say who.
    expect(words({ pausedReason: null })).toEqual({ title: "Paused", short: "Paused" });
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
