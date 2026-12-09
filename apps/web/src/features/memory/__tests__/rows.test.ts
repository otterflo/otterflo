import { describe, expect, it } from "vitest";
import {
  agoShort,
  currentCount,
  forgottenOf,
  inboxChip,
  memoryInboxRows,
  pendingSuggestions,
  problemLine,
  samePlace,
  suggestionFrom,
  suggestionHeading,
  suggestionPlace,
  teamMemoryLine,
  withInstruction,
} from "../rows";
import type { ForgottenMemory, MemorySuggestion } from "../types";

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

describe("times", () => {
  it("says how long ago, short", () => {
    expect(agoShort("2026-12-08T14:59:40.000Z", NOW)).toBe("now");
    expect(agoShort("2026-12-08T14:40:00.000Z", NOW)).toBe("20m ago");
    expect(agoShort("2026-12-08T13:00:00.000Z", NOW)).toBe("2h ago");
    expect(agoShort("2026-12-05T15:00:00.000Z", NOW)).toBe("3d ago");
    expect(agoShort("2026-11-03T15:00:00.000Z", NOW)).toBe("Nov 3");
    expect(agoShort(null, NOW)).toBe("");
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
