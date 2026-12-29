import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  currentCount,
  factDay,
  forgottenOf,
  inboxChip,
  isFresh,
  memoryInboxRows,
  newestFirst,
  pendingSuggestions,
  problemLine,
  samePlace,
  sourceStory,
  suggestionFrom,
  suggestionHeading,
  suggestionPlace,
  teamMemoryLine,
  whoSaid,
  withInstruction,
} from "../rows";
import type { ForgottenMemory, Memory, MemorySuggestion } from "../types";

const NOW = new Date("2026-12-08T15:00:00.000Z");
const hearth = { id: "t-hearth", name: "Hearth & Co." };

function suggestion(overrides: Partial<MemorySuggestion> = {}): MemorySuggestion {
  return {
    id: "s1",
    kind: "memory_suggestion",
    scope: "team",
    team: hearth,
    project: null,
    text: "Holiday drop emails go out before 9 a.m. Eastern.",
    factKind: "decision",
    since: "2026-12-08",
    replaces: null,
    source: { type: "run", id: "r", title: "Claude Code's run on HRTH-6", url: "#", open: true },
    asker: { person: { userId: "u_alex", name: "Alex Morgan" }, agent: { id: "otterflo", name: "Otterflo" }, runId: "r" },
    from: "extraction",
    status: "pending",
    decidedBy: null,
    memoryId: null,
    createdAt: "2026-12-08T14:00:00.000Z",
    expiresAt: "2026-12-22T14:00:00.000Z",
    handledAt: null,
    ...overrides,
  };
}

describe("whom a fact is from, and when", () => {
  // A day says its year once that is over.
  beforeEach(() => void vi.useFakeTimers({ now: NOW }));
  afterEach(() => void vi.useRealTimers());

  const otterflo = { id: "otterflo", name: "Otterflo" };
  const sam = { userId: "u_sam", name: "Sam Taylor" };
  const dana = { userId: "u_dana", name: "Dana Brooks" };
  const fact = (over: Partial<Memory>): Memory => ({ id: "m", text: "", confirmedBy: [], addedBy: null, savedAt: null, since: "2026-11-20", source: null, ...over }) as Memory;

  it("goes by when it was saved, else by the day its line says", () => {
    expect(factDay({ savedAt: new Date(2026, 11, 8, 0, 5).toISOString(), since: "2026-11-20" })).toBe("2026-12-08");
    expect(factDay({ savedAt: null, since: "2026-11-20" })).toBe("2026-11-20");
  });

  it("puts the newest first, and of one day the later line of the file", () => {
    const facts = [fact({ id: "a" }), fact({ id: "b" }), fact({ id: "c", savedAt: "2026-12-08T09:00:00.000Z" }), fact({ id: "d", since: "2026-10-01" })];
    expect(newestFirst(facts).map(({ id }) => id)).toEqual(["c", "b", "a", "d"]);
  });

  it("names who confirmed it, else who it was saved for", () => {
    expect(whoSaid(fact({ addedBy: { ...sam, agent: otterflo } }))).toBe("Sam");
    expect(whoSaid(fact({ addedBy: { ...sam, agent: otterflo }, confirmedBy: [dana] }))).toBe("Dana");
    expect(whoSaid(fact({}))).toBe("");
  });

  it("offers Undo for what an agent saved in the last 7 days", () => {
    const saved = { addedBy: { ...sam, agent: otterflo }, savedAt: "2026-12-02T15:00:00.000Z" };
    expect(isFresh(fact(saved), NOW)).toBe(true);
    expect(isFresh(fact({ ...saved, savedAt: "2026-12-01T14:00:00.000Z" }), NOW)).toBe(false);
    expect(isFresh(fact({ ...saved, addedBy: { ...sam, agent: null } }), NOW)).toBe(false);
    expect(isFresh(fact({ addedBy: saved.addedBy }), NOW)).toBe(false);
  });

  it("tells its story: who saved it, for whom, and who said yes", () => {
    const savedAt = new Date(2026, 11, 8, 9).toISOString();
    expect(sourceStory(fact({ addedBy: { ...sam, agent: otterflo }, savedAt }))).toBe("Otterflo saved it for Sam Taylor on Dec 8.");
    expect(sourceStory(fact({ addedBy: { ...sam, agent: null }, savedAt, confirmedBy: [sam] }))).toBe("Sam Taylor added it on Dec 8.");
    expect(sourceStory(fact({ addedBy: { ...sam, agent: otterflo }, savedAt, confirmedBy: [dana, sam] }))).toBe("Otterflo saved it for Sam Taylor on Dec 8. Confirmed by Dana Brooks and 1 more.");
    expect(sourceStory(fact({}))).toBe("In the file since Nov 20.");
    expect(sourceStory(fact({ hidden: true }))).toBe("Only you can see where this came from.");
  });
});

describe("places", () => {
  it("matches a file by its scope, teamspace and project", () => {
    const team = { scope: "team" as const, team: { id: "a" }, project: null };
    expect(samePlace(team, { scope: "team", team: { id: "a" }, project: null })).toBe(true);
    expect(samePlace(team, { scope: "team", team: { id: "b" }, project: null })).toBe(false);
    expect(samePlace({ scope: "project", team: { id: "a" }, project: { id: "p" } }, team)).toBe(false);
    expect(samePlace({ scope: "personal", team: null, project: null }, { scope: "personal", team: null, project: null })).toBe(true);
  });

  it("keeps a file's own forgotten memories, newest first", () => {
    const item = (id: string, team: string, at: string): ForgottenMemory => ({
      id,
      text: id,
      scope: "team",
      team: { id: team, name: team },
      project: null,
      forgottenAt: at,
      forgottenBy: null,
      restoreUntil: at,
    });
    const list = [item("old", "a", "2026-12-01T00:00:00Z"), item("other", "b", "2026-12-07T00:00:00Z"), item("new", "a", "2026-12-07T00:00:00Z")];
    expect(forgottenOf(list, { scope: "team", team: { id: "a" }, project: null }).map((entry) => entry.id)).toEqual(["new", "old"]);
    expect(forgottenOf(undefined, { scope: "personal", team: null, project: null })).toEqual([]);
  });

  it("counts a part's current facts with its projects'", () => {
    expect(currentCount({ facts: [1, 2] as never }, [{ facts: [3] as never }])).toBe(3);
    expect(currentCount(null, [])).toBe(0);
  });
});

describe("suggestions", () => {
  it("names where it would go and who suggests it", () => {
    expect(suggestionPlace(suggestion())).toBe("Hearth & Co.");
    expect(suggestionPlace(suggestion({ scope: "workspace", team: null }))).toBe("How we work");
    expect(suggestionHeading(suggestion())).toBe("Otterflo suggests remembering for Hearth & Co.");
    expect(suggestionHeading(suggestion({ from: "person", asker: { person: { userId: "u", name: "Dana Brooks" }, agent: null, runId: null }, scope: "workspace", team: null }))).toBe(
      "Dana Brooks suggests remembering for How we work",
    );
    expect(inboxChip(suggestion())).toBe("Remember for Hearth & Co.?");
  });

  it("says where it came from", () => {
    expect(suggestionFrom(suggestion())).toBe("From HRTH-6 · Alex Morgan's run");
    expect(suggestionFrom(suggestion({ source: { type: "chat", id: "c", title: "Holiday drop timing", open: true } }))).toBe("From Holiday drop timing");
    expect(suggestionFrom(suggestion({ source: { type: "chat", open: false } }))).toBe("From a chat");
    expect(suggestionFrom(suggestion({ source: null }))).toBeNull();
  });

  it("lists only pending ones, newest first, as Inbox rows", () => {
    const items = [suggestion({ id: "a", createdAt: "2026-12-07T00:00:00Z" }), suggestion({ id: "b", status: "added" }), suggestion({ id: "c", createdAt: "2026-12-08T00:00:00Z" })];
    expect(pendingSuggestions(items).map((item) => item.id)).toEqual(["c", "a"]);
    expect(memoryInboxRows(items).map((row) => row.key)).toEqual(["memory:c", "memory:a"]);
  });
});

describe("words", () => {
  it("explains a file's problem", () => {
    expect(problemLine("over_limit")).toBe("This file is over 64 KB, so Otterflo reads only the start.");
    expect(problemLine(null)).toBeNull();
  });

  it("adds a memory to a person's instructions as a bullet", () => {
    expect(withInstruction("Call me Alex.\n", "Alex wants weekly updates as three bullets.")).toBe("Call me Alex.\n- Alex wants weekly updates as three bullets.\n");
    expect(withInstruction("", "Short answers.")).toBe("- Short answers.\n");
  });

  it("sums up a teamspace on Settings", () => {
    expect(teamMemoryLine(3, 1)).toBe("3 memories · 1 waiting for an OK");
    expect(teamMemoryLine(1, 0)).toBe("1 memory");
    expect(teamMemoryLine(0, 0)).toBe("Nothing yet");
  });
});
