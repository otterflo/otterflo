import { describe, expect, it } from "vitest";
import { dateWords, mergeFirings, newestResult, recentStarts, runLabel, startedBy, startNumbers, startWords, tabOf } from "../past";
import type { Firing, FiringRun, Routine, RoutineResult, Wrote } from "../types";

const NOW = new Date(2026, 11, 28, 12, 0);
/** Days before now, at 8:38 AM here. */
const day = (ago: number, minute = 38) => new Date(2026, 11, 28 - ago, 8, minute).toISOString();

const run = (part: Partial<FiringRun> = {}): FiringRun => ({ id: "run", status: "finished", taskId: null, startedAt: day(0), finishedAt: day(0, 41), costCents: 15, error: null, canRead: true, ...part });
const wrote = (part: Partial<Wrote> = {}): Wrote => ({ line: "Seven bugs, nine customers.", files: 0, added: null, removed: null, sent: [], ...part });
const firing = (part: Partial<Firing> = {}): Firing => ({
  id: "f",
  routineId: "r",
  trigger: { id: "s1", kind: "schedule" },
  scheduledFor: null,
  receivedAt: day(0),
  status: "started",
  reason: null,
  error: null,
  run: run(),
  wrote: wrote(),
  summary: "Schedule, Monday 28 December 08:38 (America/New_York)",
  changes: null,
  total: null,
  payload: null,
  by: null,
  createdAt: day(0),
  ...part,
});
const result = (part: Partial<RoutineResult>): RoutineResult => ({ id: "x", firingId: "f", lane: { id: "l", name: "Sales" }, folder: null, state: "done", late: false, reason: null, error: null, run: null, taskId: null, keeper: null, holder: null, handedOver: null, dueAt: null, review: null, createdAt: day(0), ...part });

const blake = { userId: "blake", name: "Blake Parker" };
const words = (part: Partial<Firing>, reader = "blake") => startWords(firing(part), blake, reader, NOW);

describe("which starts a routine's page tells of", () => {
  const going = firing({ id: "going", run: run({ status: "running", finishedAt: null }) });
  const queuedForChat = firing({ id: "waits", status: "skipped", reason: "still_running", run: null, retryUntil: new Date(NOW.getTime() + 60_000).toISOString() });
  const whilePaused = firing({ id: "paused", status: "skipped", reason: "paused", run: null });
  const usedUp = firing({ id: "limit", status: "skipped", reason: "daily_limit", run: null });
  const over = [1, 2, 3, 4].map((ago) => firing({ id: `d${ago}`, receivedAt: day(ago) }));

  it("lists the newest three that are over", () => {
    expect(recentStarts([going, queuedForChat, whilePaused, usedUp, ...over], NOW).map(({ id }) => id)).toEqual(["limit", "d1", "d2"]);
  });

  it("says again what waited for its chat in vain", () => {
    const inVain = { ...queuedForChat, retryUntil: day(0) };
    expect(recentStarts([inVain], NOW)).toEqual([inVain]);
  });

  it("counts one with a failed lane as failed", () => {
    expect(tabOf(firing())).toBe("started");
    expect(tabOf(firing({ run: run({ status: "failed" }) }))).toBe("failed");
    expect(tabOf(firing({ status: "failed_to_start", run: null }))).toBe("failed");
    expect(tabOf(firing({ run: null, results: [result({}), result({ state: "failed" })] }))).toBe("failed");
    expect(tabOf(firing({ run: null, results: [result({}), result({ state: "failed", run: { id: "x", status: "stopped" } })] }))).toBe("started");
    expect(tabOf(whilePaused)).toBe("skipped");
  });

  it("keeps what was read before, with the news over it", () => {
    const known = [firing({ id: "b", receivedAt: day(2) }), firing({ id: "a", receivedAt: day(3) })];
    const fresh = [firing({ id: "c", receivedAt: day(1) }), firing({ id: "b", receivedAt: day(2), run: run({ status: "stopped" }) })];
    const all = mergeFirings(known, fresh);
    expect(all.map(({ id }) => id)).toEqual(["c", "b", "a"]);
    expect(all[1]!.run!.status).toBe("stopped");
  });
});

describe("whose result a routine's page shows", () => {
  const good = firing({ id: "good", receivedAt: day(7) });
  it("is the newest that went well", () => {
    expect(newestResult([firing({ id: "new" }), good])).toEqual({ shown: expect.objectContaining({ id: "new" }), trouble: null });
    expect(newestResult([firing({ id: "going", run: run({ status: "waiting_approval", finishedAt: null }) }), good]).shown).toBe(good);
  });

  it("says that a newer one failed, was stopped or couldn't start", () => {
    for (const bad of [firing({ id: "bad", run: run({ status: "failed" }) }), firing({ id: "bad", run: run({ status: "stopped" }) }), firing({ id: "bad", status: "failed_to_start", run: null })]) {
      expect(newestResult([bad, good])).toEqual({ shown: good, trouble: bad });
      expect(newestResult([bad])).toEqual({ shown: null, trouble: bad });
    }
  });

  it("isn't changed by what was skipped, and is nobody's before the first run", () => {
    expect(newestResult([firing({ status: "skipped", reason: "daily_limit", run: null }), good])).toEqual({ shown: good, trouble: null });
    expect(newestResult([])).toEqual({ shown: null, trouble: null });
  });
});

describe("what came of a start, in a few words", () => {
  it("is what it wrote first, else what it did", () => {
    expect(words({})).toEqual({ text: "Seven bugs, nine customers.", tone: "quiet" });
    expect(words({ wrote: wrote({ line: null, sent: [{ provider: "slack", handle: "Acme", summary: "Posted in #support" }] }) }).text).toBe("Posted in #support");
    expect(words({ wrote: wrote({ line: null, files: 2 }) }).text).toBe("Changed 2 files");
    expect(words({ wrote: wrote({ line: null }) }).text).toBe("Finished without writing anything");
  });

  it("doesn't say that nothing was written to someone who can't know", () => {
    expect(words({ run: run({ canRead: false }), wrote: wrote({ line: null }) }, "sam").text).toBe("Finished");
    // An older server says nothing of it.
    expect(words({ wrote: undefined }).text).toBe("Finished");
  });

  it("names the task it made", () => {
    expect(words({ run: run({ taskId: "DEV-12" }) }).text).toBe("DEV-12 · Seven bugs, nine customers.");
  });

  it("says what went wrong", () => {
    expect(words({ run: run({ status: "failed", error: "The model didn't answer.\nstack" }) })).toEqual({ text: "Failed: The model didn't answer.", tone: "failed" });
    expect(words({ run: run({ status: "failed" }) }, "sam")).toEqual({ text: "Failed", tone: "failed" });
    expect(words({ status: "failed_to_start", run: null, error: "Its agent is turned off." })).toEqual({ text: "Couldn't start: Its agent is turned off.", tone: "failed" });
    expect(words({ status: "failed_to_start", run: null, plugin: { events: [], total: 1, problem: { code: "reconnect", account: "sales@acme.example" } } }).text).toBe("Couldn't start: sales@acme.example has to be connected again");
  });

  it("says why it was skipped, in gray", () => {
    const skipped = (part: Partial<Firing>) => words({ status: "skipped", run: null, wrote: null, ...part });
    expect(skipped({ reason: "daily_limit" })).toEqual({ text: "Skipped, that day's runs were used up", tone: "quiet" });
    expect(skipped({ reason: "still_running" }).text).toBe("Skipped, its last run was still going");
    expect(skipped({ reason: "still_running", error: "Its chat was busy" }).text).toBe("Skipped, its chat was busy");
    expect(skipped({ reason: "still_running", error: "Its chat was busy", retryUntil: new Date(2026, 11, 28, 12, 38).toISOString() }).text).toBe("Waits for its chat, until 12:38 PM");
    expect(skipped({ reason: "lost_access", error: "What changed is in the folder it was in before." }).text).toBe("Skipped. What changed is in the folder it was in before.");
    expect(skipped({ reason: "something_new" as Firing["reason"] }).text).toBe("Skipped");
  });

  it("says who a run waits for, in amber only for them", () => {
    const waits = { run: run({ status: "waiting_approval", finishedAt: null }), wrote: null };
    expect(words(waits)).toEqual({ text: "Waiting for you", tone: "waiting" });
    expect(words(waits, "sam")).toEqual({ text: "Waiting for Blake", tone: "quiet" });
  });

  it("counts its lanes", () => {
    const sam = { userId: "sam", name: "Sam Taylor" };
    const lanes = { run: null, wrote: null, results: [result({}), result({}), result({ state: "review", holder: sam })] };
    expect(words(lanes)).toEqual({ text: "1 waiting for Sam, 2 done", tone: "quiet" });
    expect(words(lanes, "sam")).toEqual({
      text: "1 waiting for you, 2 done",
      tone: "waiting",
      parts: [
        { text: "1 waiting for you", tone: "waiting" },
        { text: "2 done", tone: "quiet" },
      ],
    });
    expect(words({ ...lanes, results: [result({}), result({ state: "failed" })] })).toMatchObject({ text: "1 failed, 1 done", tone: "failed" });
    // Its lanes, and no chat, were busy.
    expect(words({ status: "skipped", reason: "still_running", error: "Sales's run from an earlier firing is still going.", run: null, wrote: null }).text).toBe("Skipped, its last run was still going");
  });

  it("says that what it made waits to be checked by the reader, or for too long", () => {
    const sam = { userId: "sam", name: "Sam Taylor" };
    const waits = (part: Partial<RoutineResult> = {}) => ({ run: run({ taskId: "DEV-12" }), results: [result({ lane: null, state: "review", holder: sam, ...part })] });
    expect(words(waits(), "sam")).toEqual({ text: "DEV-12 · Waiting for you", tone: "waiting" });
    expect(words(waits())).toEqual({ text: "DEV-12 · Seven bugs, nine customers.", tone: "quiet" });
    expect(words(waits({ late: true }))).toEqual({ text: "DEV-12 · Late, waiting for Sam", tone: "failed" });
    expect(words(waits({ state: "done" }), "sam")).toEqual({ text: "DEV-12 · Seven bugs, nine customers.", tone: "quiet" });
  });
});

describe("what started it, and its numbers", () => {
  const folder: Routine["folder"] = { teamId: "dev", projectId: null, name: "Development", path: "/Development" };
  const mondays = { id: "s1", kind: "schedule" as const, cron: "38 8 * * 1", timeZone: "America/New_York", nextAt: null };

  it("names the schedule only where there is more than one", () => {
    expect(startedBy(firing(), { triggers: [mondays], folder }, "blake")).toBe("On schedule");
    expect(startedBy(firing(), { triggers: [mondays, { ...mondays, id: "s2", cron: "0 17 * * 5" }], folder }, "blake")).toBe("Mondays, 8:38 AM Eastern");
  });

  it("names who ran it", () => {
    const manual = firing({ trigger: { id: null, kind: "manual" }, by: blake });
    expect(startedBy(manual, { triggers: [], folder }, "blake")).toBe("Run now by you");
    expect(startedBy(manual, { triggers: [], folder }, "sam")).toBe("Run now by Blake Parker");
  });

  it("says how long it took and what it cost, once it is over and known", () => {
    expect(startNumbers(firing())).toEqual(["3m 00s", "$0.15"]);
    expect(startNumbers(firing({ run: run({ costCents: null }) }))).toEqual(["3m 00s"]);
    expect(startNumbers(firing({ run: run({ status: "running", finishedAt: null, costCents: 4 }) }))).toEqual([]);
    expect(startNumbers(firing({ run: null }))).toEqual([]);
  });

  it("calls a run by its day, and by its time where that day has more", () => {
    const [today, before] = [firing({ id: "a" }), firing({ id: "b", receivedAt: day(7), run: run({ finishedAt: day(7, 41) }) })];
    expect(runLabel(today, [today, before], NOW)).toBe("Today's run");
    expect(runLabel(before, [today, before], NOW)).toBe("The run on December 21");
    expect(dateWords(new Date(2025, 11, 21, 8, 41).toISOString(), NOW)).toBe("Dec 21, 2025");
    const second = firing({ id: "c", receivedAt: day(7, 50), run: run({ finishedAt: day(7, 55) }) });
    expect(runLabel(before, [today, second, before], NOW)).toBe("The run on December 21 at 8:41 AM");
  });
});
