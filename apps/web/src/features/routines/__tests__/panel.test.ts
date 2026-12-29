import { describe, expect, it } from "vitest";
import { Clock01Icon, GithubIcon, Mail01Icon, PauseIcon } from "@otterflo/ui/lib/icons";
import { NO_FILTER } from "../filter";
import { panelRoutines, routineRow, waitingTag, wroteTags } from "../panel";
import type { LastRun, Routine, Wrote } from "../types";

const BLAKE = { userId: "u-blake", name: "Blake Parker" };
const QUINN = { userId: "u-quinn", name: "Quinn Foster" };

const now = new Date(2026, 11, 28, 9, 12);
const at = (day: number, hour: number, minute = 0) => new Date(2026, 11, day, hour, minute).toISOString();
const here = Intl.DateTimeFormat().resolvedOptions().timeZone;

const wrote = (patch: Partial<Wrote> = {}): Wrote => ({ line: "Seven bugs, nine customers.", files: 0, added: null, removed: null, sent: [], ...patch });

const ran = (status: string, patch: Partial<LastRun> = {}): LastRun => ({
  firingId: "f-1",
  at: at(28, 8, 38),
  status,
  finishedAt: at(28, 8, 41),
  run: { id: "run-1", status, startedAt: at(28, 8, 38), finishedAt: at(28, 8, 41) },
  wrote: wrote(),
  ...patch,
});

function routine(name: string, patch: Partial<Routine> = {}): Routine {
  return {
    id: `r-${name}`,
    workspaceId: "ws",
    name,
    description: "",
    folder: { teamId: "t-dev", projectId: null, name: "Development", path: "/Development" },
    owner: BLAKE,
    agent: { id: "otterflo", name: "Otterflo", model: { provider: "auto", id: "auto" } },
    mode: "auto",
    budget: { maxCostCents: null, maxMinutes: null },
    instruction: "Look at the new bugs.",
    action: { kind: "chat", chatId: "c-1" },
    triggers: [{ id: "t-1", kind: "schedule", cron: "38 8 * * 1", timeZone: here, nextAt: null }],
    limits: { maxLanesAtOnce: 3, maxRunsPerDay: 24 },
    lanes: [],
    keeper: null,
    combinedInto: null,
    state: "active",
    pausedReason: null,
    pausedAt: null,
    pausedBy: null,
    runsToday: 1,
    nextRunAt: at(28, 17),
    lastFiring: { id: "f-1", kind: "schedule", status: "started", reason: null, at: at(28, 8, 38), runId: "run-1" },
    lastRun: ran("finished"),
    canEdit: true,
    canManage: true,
    createdAt: at(1, 9),
    updatedAt: at(1, 9),
    ...patch,
  };
}

const paused = (patch: Partial<Routine>): Partial<Routine> => ({ state: "paused", pausedAt: at(20, 9), nextRunAt: null, ...patch });
const marketing = { teamId: "t-mkt", projectId: null, name: "Marketing", path: "/Marketing" };

describe("which routines the panel shows", () => {
  const all = [
    routine("Weekly bug digest"),
    routine("Failed payments", { triggers: [{ id: "t", kind: "webhook", hookId: "h", url: "https://hooks.acme.example/h" }] }),
    routine("Social mentions", paused({ folder: marketing, owner: QUINN, pausedReason: "manual", pausedBy: QUINN })),
    routine("Release notes", { folder: marketing, owner: QUINN }),
  ];
  const names = (list: readonly Routine[]) => list.map((each) => each.name);

  it("shows all of them by name, the paused ones apart, whoever they belong to", () => {
    const shown = panelRoutines(all, { filter: NO_FILTER, team: null, readerId: BLAKE.userId });
    expect(names(shown.on)).toEqual(["Failed payments", "Release notes", "Weekly bug digest"]);
    expect(names(shown.paused)).toEqual(["Social mentions"]);
    expect([...shown.byTeam]).toEqual([
      ["t-dev", 2],
      ["t-mkt", 2],
    ]);
  });

  it("shows one folder's, and every folder keeps its number", () => {
    const shown = panelRoutines(all, { filter: NO_FILTER, team: "t-mkt", readerId: BLAKE.userId });
    expect([names(shown.on), names(shown.paused)]).toEqual([["Release notes"], ["Social mentions"]]);
    expect(shown.byTeam.get("t-dev")).toBe(2);
  });

  it("counts for a folder what a click on it would show", () => {
    const shown = panelRoutines(all, { filter: { ...NO_FILTER, mine: true }, team: null, readerId: BLAKE.userId });
    expect(names(shown.on)).toEqual(["Failed payments", "Weekly bug digest"]);
    expect(shown.byTeam.get("t-mkt")).toBeUndefined();
  });
});

describe("a routine's row", () => {
  const row = (patch: Partial<Routine>, run?: Parameters<typeof routineRow>[1]["run"], readerId = BLAKE.userId) => routineRow(routine("Weekly bug digest", patch), { readerId, run, now });

  it("says what starts it, and when its last run ended", () => {
    expect(row({})).toEqual({ icon: Clock01Icon, text: "Mondays, 8:38 AM", tags: [], time: "8:41 AM", working: false });
    expect(row({ lastRun: ran("finished", { finishedAt: at(25, 8, 41) }) }).time).toBe("Fri");
    expect(row({ lastRun: null, lastFiring: null }).time).toBeUndefined();
  });

  it("counts the other ways it starts", () => {
    const triggers: Routine["triggers"] = [
      { id: "g", kind: "github", on: ["check.failed"] },
      { id: "e", kind: "event", on: ["file.updated"], path: null, status: null },
      { id: "t", kind: "schedule", cron: "0 8 * * *", timeZone: here, nextAt: null },
    ];
    const shown = row({ triggers });
    expect(shown.icon).toBe(GithubIcon);
    expect(shown.text).toBe("When a check fails +2");
    expect(row({ triggers: [{ id: "p", kind: "plugin", accountId: "a", account: null, event: "email.received", conditions: [] }] }).icon).toBe(Mail01Icon);
  });

  it("says what the last run did, the most useful first", () => {
    const text = (patch: Partial<Wrote>) => row({ lastRun: ran("finished", { wrote: wrote(patch) }) }).tags.map((tag) => `${tag.tone} ${tag.text}`);
    expect(text({ files: 2 })).toEqual(["blue 2 files"]);
    expect(text({ files: 1, added: 64, removed: 21 })).toEqual(["green +64", "red \u221221"]);
    expect(text({ files: 3, sent: [{ provider: "slack", handle: "Acme", summary: "Posted" }] })).toEqual(["green Sent"]);
    // Some, and the server doesn't know how many.
    expect(text({ files: null })).toEqual(["blue Changed"]);
    expect(text({})).toEqual([]);
    expect(wroteTags(null)).toEqual([]);
  });

  it("says that it failed or was stopped, with the time", () => {
    expect(row({ lastRun: ran("failed", { wrote: null }) })).toMatchObject({ tags: [{ tone: "red", text: "Failed" }], time: "8:41 AM" });
    expect(row({ lastRun: ran("stopped", { wrote: null }) })).toMatchObject({ tags: [{ tone: "gray", text: "Stopped" }] });
    expect(row({ lastFiring: { id: "f-2", kind: "schedule", status: "failed_to_start", reason: null, at: at(28, 9), runId: null } })).toMatchObject({ tags: [{ tone: "red", text: "Failed" }], time: "9:00 AM" });
  });

  it("works while its run goes, and waits only for its owner in amber", () => {
    const run = { id: "run-2", status: "running" as const, startedAt: at(28, 9, 10) };
    expect(row({}, run)).toMatchObject({ working: true, tags: [], time: "9:10 AM" });
    expect(row({}, { ...run, status: "waiting_approval" })).toMatchObject({ working: false, tags: [{ tone: "amber", text: "Waiting for you" }] });
    expect(row({}, { ...run, status: "waiting_approval" }, QUINN.userId)).toMatchObject({ tags: [{ tone: "gray", text: "Waiting for Blake" }] });
    expect(waitingTag(QUINN, QUINN.userId).tone).toBe("amber");
  });

  it("says why a paused one is paused, and nothing about its last run", () => {
    expect(row(paused({ pausedReason: "manual", pausedBy: QUINN }))).toEqual({ icon: PauseIcon, text: "Paused by Quinn", tags: [], time: undefined, working: false });
    expect(row(paused({ pausedReason: "failures", lastRun: ran("failed") }))).toMatchObject({ text: "Paused after 3 failures", tags: [] });
    // Run once more by hand while it is paused.
    expect(row(paused({ pausedReason: "manual", pausedBy: QUINN }), { id: "run-2", status: "running", startedAt: at(28, 9, 10) }).working).toBe(true);
  });
});
