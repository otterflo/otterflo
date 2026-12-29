import { describe, expect, it } from "vitest";
import { emptyTree } from "@/lib/tree/tree-state";
import { accountsOf, changeChips, changedFacts, type Names } from "../change-words";
import type { Routine, RoutineVersion, UpdateRoutineInput } from "../types";
import { backToInput, changedLines, instructionsAt, rewrittenSince, routineChanges, withoutChangeInput, type RoutineChange } from "../versions";

const ALEX = { userId: "u-alex", name: "Alex Morgan" };
const SAM = { userId: "u-sam", name: "Sam Taylor" };
const AGENT = { id: "otterflo", name: "Otterflo" };
const ROUTINE = { id: "r-1", name: "Weekly bug digest", folder: { teamId: "t-1", projectId: null, name: "Development", path: "/Development" } };

const V1 = "Read every bug since last Monday.\n\nStart with the customer.\n\nPost the list in #support.";
const V2 = "Read every bug since last Monday.\n\nStart with the customer, then say what hurts them.\n\nPost the list in #support.";
const V3 = "Read every bug since last Monday.\n\nStart with the customer, then say what hurts them.\n\nPost the list in #support before nine.";

let count = 0;
function version(over: Partial<RoutineVersion> & Pick<RoutineVersion, "at">): RoutineVersion {
  return { version: ++count, kind: "changed", reason: null, by: ALEX, agent: null, fields: Object.keys(over.after ?? {}), before: null, after: null, chatId: null, runId: null, ...over };
}

/** The versions as the server sends them: the newest first. */
const changesOf = (versions: RoutineVersion[], me = ALEX.userId) => routineChanges([...versions].reverse(), ROUTINE, { tree: emptyTree, me, timeZone: "UTC" });

const instruct = (before: string, after: string, over: Partial<RoutineVersion> & Pick<RoutineVersion, "at">) => version({ before: { instruction: before }, after: { instruction: after }, ...over });

describe("a routine's versions as the lines of its History", () => {
  it("are one line for what one hand did in one go, with how it was before the first and after the last", () => {
    const changes = changesOf([
      version({ kind: "created", at: "2026-12-20T09:00:00Z" }),
      instruct(V1, V2, { at: "2026-12-27T09:00:00Z", agent: AGENT, runId: "run-1" }),
      instruct(V2, V3, { at: "2026-12-27T09:10:00Z", agent: AGENT, runId: "run-1" }),
      version({ kind: "paused", at: "2026-12-27T10:00:00Z", by: SAM, reason: "manual" }),
    ]);
    expect(changes.map(({ title, by, kind }) => [title, by.text, kind])).toEqual([
      ["Paused", "Sam Taylor", "paused"],
      ["Changed its instructions", "Otterflo, for you", "changed"],
      ["New routine", "You", "created"],
    ]);
    expect(changes[1]).toMatchObject({ at: "2026-12-27T09:10:00Z", fields: ["instruction"], before: { instruction: V1 }, after: { instruction: V3 } });
  });

  it("keep the parts of its limits that several saves changed", () => {
    const [change] = changesOf([
      version({ at: "2026-12-27T09:00:00Z", before: { limits: { maxRunsPerDay: 24 } }, after: { limits: { maxRunsPerDay: 5 } } }),
      version({ at: "2026-12-27T09:01:00Z", before: { limits: { maxHelpers: 0 } }, after: { limits: { maxHelpers: 3 } } }),
    ]);
    expect(change).toMatchObject({ before: { limits: { maxRunsPerDay: 24, maxHelpers: 0 } }, after: { limits: { maxRunsPerDay: 5, maxHelpers: 3 } } });
  });

  it("know a new webhook secret as a change of nothing else, and don't know what the reader may not see", () => {
    const changes = changesOf([
      version({ at: "2026-12-26T09:00:00Z", fields: ["webhookSecret"] }),
      version({ at: "2026-12-27T09:00:00Z", fields: ["folder"], before: null, after: { folder: { teamId: "t-1", projectId: null } } }),
    ]);
    expect(changes.map(({ before }) => before)).toEqual([null, {}]);
  });
});

describe("the lines changed last", () => {
  const byAgent = instruct(V1, V2, { at: "2026-12-27T09:10:00Z", agent: AGENT });

  it("are the ones an agent or someone else wrote", () => {
    const found = changedLines(changesOf([byAgent]), V2);
    expect([...found!.lines]).toEqual([3]);
    expect(found!.change.by.text).toBe("Otterflo, for you");
    expect([...changedLines(changesOf([instruct(V1, V2, { at: "2026-12-27T09:10:00Z", by: SAM })]), V2)!.lines]).toEqual([3]);
  });

  it("aren't marked when the reader wrote them, when something else changed since, or when the page isn't there yet", () => {
    expect(changedLines(changesOf([instruct(V1, V2, { at: "2026-12-27T09:10:00Z" })]), V2)).toBeNull();
    expect(changedLines(changesOf([byAgent, version({ at: "2026-12-27T11:00:00Z", before: { name: "Bugs" }, after: { name: ROUTINE.name } })]), V2)).toBeNull();
    expect(changedLines(changesOf([byAgent]), V3)).toBeNull();
    expect(changedLines([], V1)).toBeNull();
  });

  it("stay marked after a pause, and are none where lines were only taken out", () => {
    expect(changedLines(changesOf([byAgent, version({ kind: "paused", at: "2026-12-27T11:00:00Z", reason: "manual" })]), V2)?.lines.size).toBe(1);
    expect(changedLines(changesOf([instruct("One\nTwo", "One", { at: "2026-12-27T09:10:00Z", agent: AGENT })]), "One")).toBeNull();
  });
});

describe("taking one change out", () => {
  const withName = version({ at: "2026-12-27T12:00:00Z", by: SAM, before: { name: "Bugs" }, after: { name: ROUTINE.name } });

  it("sends back how it was, and nothing that came later", async () => {
    const changes = changesOf([instruct(V1, V2, { at: "2026-12-27T09:00:00Z", agent: AGENT }), withName]);
    expect(await withoutChangeInput(changes[1]!, changes, V2)).toEqual({ instruction: V1 });
    expect(await withoutChangeInput(changes[0]!, changes, V2)).toEqual({ name: "Bugs" });
  });

  it("keeps the lines others wrote since", async () => {
    const changes = changesOf([instruct(V1, V2, { at: "2026-12-27T09:00:00Z", agent: AGENT }), instruct(V2, V3, { at: "2026-12-27T12:00:00Z", by: SAM })]);
    expect(await withoutChangeInput(changes[1]!, changes, V3)).toEqual({ instruction: "Read every bug since last Monday.\n\nStart with the customer.\n\nPost the list in #support before nine." });
  });

  it("doesn't guess when the same line, or the same setting, was changed again", async () => {
    const again = "Read every bug since last Monday.\n\nStart with who it hurts.\n\nPost the list in #support.";
    const lines = changesOf([instruct(V1, V2, { at: "2026-12-27T09:00:00Z", agent: AGENT }), instruct(V2, again, { at: "2026-12-27T12:00:00Z", by: SAM })]);
    expect(await withoutChangeInput(lines[1]!, lines, again)).toBeNull();
    const names = changesOf([version({ at: "2026-12-27T08:00:00Z", agent: AGENT, before: { name: "Digest" }, after: { name: "Bugs" } }), withName]);
    expect(await withoutChangeInput(names[1]!, names, V1)).toBeNull();
  });

  it("takes the parts of its limits one by one", async () => {
    const changes = changesOf([
      version({ at: "2026-12-27T08:00:00Z", agent: AGENT, before: { limits: { maxRunsPerDay: 24 } }, after: { limits: { maxRunsPerDay: 5 } } }),
      version({ at: "2026-12-27T09:00:00Z", by: SAM, before: { limits: { maxHelpers: 0 } }, after: { limits: { maxHelpers: 3 } } }),
    ]);
    expect(await withoutChangeInput(changes[1]!, changes, V1)).toEqual({ limits: { maxRunsPerDay: 24 } });
  });

  it("has nothing to send when someone took it out already, and none for a pause", async () => {
    const changes = changesOf([
      instruct(V1, V2, { at: "2026-12-27T09:00:00Z", agent: AGENT }),
      instruct(V2, V1, { at: "2026-12-27T12:00:00Z", by: SAM }),
      version({ kind: "paused", at: "2026-12-27T13:00:00Z", reason: "manual" }),
    ]);
    expect(await withoutChangeInput(changes[2]!, changes, V1)).toEqual({});
    expect(await withoutChangeInput(changes[0]!, changes, V1)).toBeNull();
  });
});

describe("going back to how it was after a change", () => {
  const changes = changesOf([
    version({ kind: "created", at: "2026-12-20T09:00:00Z" }),
    instruct(V1, V2, { at: "2026-12-26T09:00:00Z", agent: AGENT }),
    version({ at: "2026-12-26T12:00:00Z", by: SAM, before: { name: "Bugs", limits: { maxRunsPerDay: 24 } }, after: { name: "Digest", limits: { maxRunsPerDay: 5 } } }),
    instruct(V2, V3, { at: "2026-12-27T09:00:00Z", agent: AGENT }),
  ]);
  const [newest, , first, made] = changes as [RoutineChange, RoutineChange, RoutineChange, RoutineChange];

  it("sends every field that changed since as it was right after it", () => {
    expect(backToInput(first, changes)).toEqual({ instruction: V2, name: "Bugs", limits: { maxRunsPerDay: 24 } });
    expect(backToInput(made, changes)).toEqual({ instruction: V1, name: "Bugs", limits: { maxRunsPerDay: 24 } });
    expect(backToInput(newest, changes)).toBeNull();
  });

  it("says what its instructions were then", () => {
    expect([newest, first, made].map((change) => instructionsAt(change, changes, V3))).toEqual([V3, V2, V1]);
  });

  it("isn't there when something since isn't the reader's to see", () => {
    const hidden = changesOf([version({ kind: "created", at: "2026-12-20T09:00:00Z" }), version({ at: "2026-12-26T09:00:00Z", fields: ["folder"], after: { folder: { teamId: "t-2", projectId: null } } })]);
    expect(backToInput(hidden[1]!, hidden)).toBeNull();
  });
});

describe("a change's settings in words", () => {
  const names: Names = {
    folder: ({ teamId }) => (teamId === "t-1" ? "Development" : "Marketing"),
    person: (id) => (id === SAM.userId ? SAM.name : ALEX.name),
    agent: (id) => (id === "otterflo" ? "Otterflo" : "Claude Code"),
    place: (where) => where ?? "Otterflo cloud",
    account: accountsOf({ triggers: [{ id: "x", kind: "plugin", accountId: "a-1", account: { id: "a-1", handle: "hello@acme.example", provider: "imap", providerName: "Email", status: "active" }, event: "email.received", conditions: [] }] } as unknown as Pick<Routine, "triggers">),
  };
  const facts = (before: UpdateRoutineInput, after: UpdateRoutineInput, fields: string[] = Object.keys(after)) => changedFacts({ before, after, fields }, names).map(({ label, before: was, after: now }) => [label, was, now]);

  it("say each as it was and as it became", () => {
    expect(facts({ name: "Bugs", description: null, folder: { teamId: "t-1" } }, { name: "Digest", description: "Mondays", folder: { teamId: "t-2" } })).toEqual([
      ["Name", "Bugs", "Digest"],
      ["Description", "None", "Mondays"],
      ["Folder", "Development", "Marketing"],
    ]);
    expect(
      facts(
        { triggers: [{ id: "x", kind: "schedule", cron: "38 8 * * 1", timeZone: "America/New_York" }] },
        { triggers: [{ id: "x", kind: "schedule", cron: "0 9 * * 1", timeZone: "America/New_York" }, { kind: "plugin", accountId: "a-1", event: "email.received", conditions: [] }] },
      ),
    ).toEqual([["When it runs", "Mondays, 8:38 AM Eastern", expect.stringMatching(/^Mondays, 9:00 AM Eastern\n.*hello@/)]]);
  });

  it("name only what changed of its agent, its limits and what it makes", () => {
    const model = { provider: "anthropic", id: "claude-opus-4-1" };
    expect(facts({ agent: { id: "otterflo", model, effort: null, where: null } }, { agent: { id: "otterflo", model, effort: "high", where: null } })).toEqual([["Effort", "As in the workspace’s settings", "High"]]);
    expect(facts({ budget: { maxCostCents: null }, limits: { maxRunsPerDay: 24 } }, { budget: { maxCostCents: 200 }, limits: { maxRunsPerDay: 5 } })).toEqual([
      ["Budget for a run", "As in the workspace’s settings", "$2.00"],
      ["Runs a day at most", "24", "5"],
    ]);
    expect(facts({ action: { kind: "chat" } }, { action: { kind: "task", title: "Digest", description: "", status: "todo" } })).toEqual([
      ["Each run", "Writes in its chat", "Makes a task and starts it"],
      ["Its tasks’ title", "None", "Digest"],
      ["Its tasks start in", "None", "To do"],
    ]);
  });

  it("say who checks it and by when, and that a secret was made new", () => {
    expect(facts({ keeper: null }, { keeper: { userId: ALEX.userId, backupUserId: SAM.userId, deadline: { time: "11:30", day: null, timeZone: "UTC" } } })).toEqual([["Who checks it", "Nobody", "Alex Morgan by 11:30 AM, else Sam Taylor"]]);
    expect(facts({}, {}, ["webhookSecret"])).toEqual([["The webhook’s secret", "The old one", "A new one"]]);
  });
});

describe("a change in a line of the History", () => {
  const names: Names = { folder: () => "Development", person: () => SAM.name, agent: () => "Otterflo", place: () => "Otterflo cloud", account: () => null };
  const chips = (before: UpdateRoutineInput, after: UpdateRoutineInput, fields: string[] = Object.keys(after)) => changeChips({ before, after, fields }, names).map(({ text, mark }) => (mark ? `${mark} ${text}` : text));

  it("shows the one thing that changed, as it was and as it became", () => {
    const mondays = { id: "s", kind: "schedule" as const, timeZone: "America/New_York" };
    expect(chips({ triggers: [{ ...mondays, cron: "0 9 * * 1" }] }, { triggers: [{ ...mondays, cron: "38 8 * * 1" }] })).toEqual(["removed Mondays, 9:00 AM Eastern", "added Mondays, 8:38 AM Eastern"]);
    expect(chips({ instruction: "Read the bugs.\nPost it." }, { instruction: "Read the bugs.\nPost it in #support." })).toEqual(["removed Post it.", "added Post it in #support."]);
    expect(chips({ instruction: "Read the bugs." }, { instruction: "Read the bugs.\nPost it." })).toEqual(["added Post it."]);
  });

  it("counts lines that are too long or too many to show, and leaves the rest to its page", () => {
    expect(chips({ instruction: V1 }, { instruction: V2 })).toEqual(["1 line"]);
    expect(chips({ instruction: "One\nTwo\nThree" }, { instruction: "1\n2\nThree" })).toEqual(["2 lines"]);
    expect(chips({ name: "Bugs", instruction: "One" }, { name: "Digest", instruction: "Two" })).toEqual([]);
    expect(chips({ name: "Bugs", description: null }, { name: "Digest", description: "Mondays" })).toEqual([]);
    expect(chips({ description: null }, { description: "What hurt customers since the last one, the worst first" })).toEqual([]);
  });
});

describe("what a run wrote before its routine was changed", () => {
  const changes = changesOf([
    version({ kind: "created", at: "2026-12-20T09:00:00Z" }),
    instruct(V1, V2, { at: "2026-12-27T09:00:00Z", agent: AGENT, runId: "run-1" }),
    version({ at: "2026-12-27T11:00:00Z", fields: ["name"], before: { name: "Bugs" }, after: { name: "Digest" } }),
  ]);

  it("knows the change that came after it started", () => {
    expect(rewrittenSince(changes, "2026-12-27T08:38:00Z")).toMatchObject({ rewroteAt: "2026-12-27T09:00:00Z" });
  });

  it("isn't out of date for a new name, or once it ran again", () => {
    expect(rewrittenSince(changes, "2026-12-27T10:00:00Z")).toBeNull();
    expect(rewrittenSince([], "2026-12-27T10:00:00Z")).toBeNull();
  });
});
