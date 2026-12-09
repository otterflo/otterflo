import { describe, expect, it } from "vitest";
import {
  changedBit,
  confirmedLine,
  factCount,
  forgetAllText,
  isMemoryComment,
  isMemoryFilePath,
  looksChanged,
  memoriesCount,
  memoryFilePlace,
  memoryFileText,
  noteLead,
  partTarget,
  partsFor,
  pastRange,
  placeLabel,
  readMetadata,
  recentRows,
  rowPerson,
  shortDate,
  sinceLabel,
  sourceChip,
  trimFact,
  wasLine,
} from "../model";
import type { Memory, MemoryPart, RecentMemory } from "../types";

const NOW = new Date("2026-12-08T15:00:00.000Z");

function memory(overrides: Partial<Memory> = {}): Memory {
  return {
    id: "m_7q2x9k4d1w",
    text: "Launch day is December 29, 2026.",
    kind: "date",
    scope: "team",
    team: { id: "t-fern", name: "Fernway" },
    project: null,
    path: "/Fernway/MEMORY.md",
    section: "current",
    since: "2026-12-08",
    until: null,
    source: { type: "run", id: "r1", title: "Claude Code's run on FERN-2", url: "#", open: true },
    confirmedBy: [],
    addedBy: { userId: "u_alex", name: "Alex Morgan", agent: { id: "otterflo", name: "Otterflo" } },
    savedAt: "2026-12-08T14:00:00.000Z",
    replaces: null,
    url: "#memory-m_7q2x9k4d1w",
    canEdit: true,
    canUndo: true,
    ...overrides,
  };
}

function part(overrides: Partial<MemoryPart> = {}): MemoryPart {
  return {
    scope: "team",
    team: { id: "t-fern", name: "Fernway" },
    project: null,
    path: "/Fernway/MEMORY.md",
    nodeId: "n1",
    version: 3,
    canEdit: true,
    facts: [memory()],
    past: [],
    pastCount: 0,
    limits: { facts: 150, past: 300, bytes: 65536 },
    problem: null,
    ...overrides,
  };
}

describe("dates", () => {
  it("shows a day as Dec 8, with the year only when it isn't this one", () => {
    expect(shortDate("2026-12-08", NOW)).toBe("Dec 8");
    expect(shortDate("2025-11-02", NOW)).toBe("Nov 2, 2025");
    expect(shortDate("not a date", NOW)).toBe("");
  });

  it("says since today, or since the day", () => {
    expect(sinceLabel("2026-12-08", NOW)).toBe("since today");
    expect(sinceLabel("2026-11-18", NOW)).toBe("since Nov 18");
  });

  it("gives a Past fact its dates", () => {
    expect(pastRange({ since: "2026-11-02", until: "2026-12-08" }, NOW)).toBe("Nov 2 to Dec 8");
    expect(pastRange({ since: "2026-11-02", until: null }, NOW)).toBe("Nov 2");
  });
});

describe("places", () => {
  it("names each part as the Guide does", () => {
    expect(placeLabel({ scope: "personal", team: null, project: null })).toBe("Just for you");
    expect(placeLabel({ scope: "workspace", team: null, project: null }, "Acme Studio")).toBe("Acme Studio");
    expect(placeLabel({ scope: "team", team: { name: "Fernway" }, project: null })).toBe("Fernway");
    expect(placeLabel({ scope: "project", team: { name: "Fernway" }, project: { name: "Spring launch" } })).toBe("Spring launch");
  });

  it("finds a part's files: its own, then its projects'", () => {
    const fernway = part();
    const spring = part({ scope: "project", project: { id: "p1", name: "Spring launch" }, path: "/Fernway/Projects/Spring launch/MEMORY.md" });
    const mine = part({ scope: "personal", team: null, path: "/Private/MEMORY.md" });
    const everyone = part({ scope: "workspace", team: null, path: "/MEMORY.md", nodeId: null });
    const all = [everyone, fernway, spring, mine];
    expect(partsFor(all, { scope: "team", teamId: "t-fern" })).toEqual({ own: fernway, projects: [spring] });
    expect(partsFor(all, { scope: "personal" })).toEqual({ own: mine, projects: [] });
    expect(partsFor(all, { scope: "workspace" })).toEqual({ own: everyone, projects: [] });
    expect(partsFor(undefined, { scope: "team", teamId: "x" })).toEqual({ own: null, projects: [] });
  });

  it("makes a part a target", () => {
    expect(partTarget(part())).toEqual({ scope: "team", teamId: "t-fern", projectId: undefined });
    expect(partTarget(part({ scope: "project", project: { id: "p1", name: "Spring launch" } }))).toEqual({ scope: "project", teamId: "t-fern", projectId: "p1" });
  });

  it("counts a part's facts", () => {
    expect(factCount(part({ pastCount: 2 }))).toEqual({ current: 1, past: 2 });
    expect(factCount(null)).toEqual({ current: 0, past: 0 });
  });
});

describe("sources", () => {
  it("shows the title to a reader who can open it", () => {
    expect(sourceChip({ type: "chat", id: "c", title: "Launch timing", open: true })).toEqual({ label: "Launch timing", icon: "chat" });
    expect(sourceChip({ type: "comment", id: "c", title: "Dana Brooks's comment on FERN-8", open: true })?.icon).toBe("task");
  });

  it("names only the kind to a reader who can't", () => {
    expect(sourceChip({ type: "chat", open: false })).toEqual({ label: "From a chat", icon: "chat" });
    expect(sourceChip({ type: "run", open: false })?.label).toBe("From an agent's run");
    expect(sourceChip({ type: "file", open: false })?.label).toBe("From a file");
  });

  it("says who typed a line by hand", () => {
    expect(sourceChip({ type: "person", id: "u", title: "Added by Sam Taylor", open: true })?.label).toBe("Added by Sam Taylor");
    expect(sourceChip({ type: "person", id: "u", title: "Sam Taylor", open: true })?.label).toBe("Added by Sam Taylor");
    expect(sourceChip(null, { addedBy: { userId: "u", name: "Dana Brooks", agent: null } })?.label).toBe("Added by Dana Brooks");
    expect(sourceChip(null, { addedBy: { userId: "u", name: "x", agent: { id: "otterflo", name: "Otterflo" } } })).toBeNull();
  });

  it("hides where a hidden memory came from", () => {
    expect(sourceChip({ type: "run", id: "r", title: "Gmail", open: true }, { hidden: true, addedBy: null })).toEqual({ label: "Hidden step", icon: "hidden" });
  });
});

describe("who said yes", () => {
  it("names who confirmed it, else says Otterflo saved it", () => {
    expect(confirmedLine(memory())).toBe("Saved by Otterflo");
    expect(confirmedLine(memory({ confirmedBy: [{ userId: "u", name: "Alex Morgan" }] }))).toBe("Confirmed by Alex");
    expect(confirmedLine(memory({ confirmedBy: [{ userId: "u", name: "Alex Morgan" }, { userId: "s", name: "Sam Taylor" }] }))).toBe("Confirmed by Alex and 1 more");
    expect(confirmedLine(memory({ addedBy: { userId: "d", name: "Dana Brooks", agent: null } }))).toBe("Added by Dana");
  });

  it("shows the person who confirmed it, or added it by hand, never Otterflo", () => {
    expect(rowPerson(memory())).toBeNull();
    expect(rowPerson(memory({ confirmedBy: [{ userId: "s", name: "Sam Taylor" }] }))).toEqual({ userId: "s", name: "Sam Taylor" });
    expect(rowPerson(memory({ addedBy: { userId: "d", name: "Dana Brooks", agent: null } }))?.name).toBe("Dana Brooks");
  });
});

describe("editing", () => {
  it("calls a new date or number a change, and new words a correction", () => {
    expect(looksChanged("Launch day is December 15, 2026.", "Launch day is December 29, 2026.")).toBe(true);
    expect(looksChanged("Invoices go out on the 1st", "Invoices go out on the 15th")).toBe(true);
    expect(looksChanged("Dana reviews on Fridays", "Dana reviews on Tuesdays")).toBe(true);
    expect(looksChanged("Captions use sentence case", "Captions are in sentence case")).toBe(false);
    expect(looksChanged("Same words", "Same words")).toBe(false);
  });

  it("finds the bit that changed", () => {
    expect(changedBit("Launch day is December 15, 2026.", "Launch day is December 29, 2026.")).toBe("December 15");
    expect(changedBit("Demos run 30 minutes", "Demos run 45 minutes")).toBe("30");
    expect(changedBit("Same", "Same")).toBeNull();
  });
});

describe("the chat line", () => {
  it("leads with where it was remembered", () => {
    expect(noteLead({ action: "saved", scope: "personal", team: null, project: null })).toEqual({ lead: "Remembered", place: null });
    expect(noteLead({ action: "replaced", scope: "team", team: { id: "t", name: "Fernway" }, project: null })).toEqual({ lead: "Remembered for", place: "Fernway" });
    expect(noteLead({ action: "saved", scope: "project", team: { id: "t", name: "Fernway" }, project: { id: "p", name: "Spring launch" } }).place).toBe("Spring launch");
    expect(noteLead({ action: "kept_personal", scope: "personal", team: null, project: null }).lead).toBe("Remembered for you");
    expect(noteLead({ action: "suggested", scope: "team", team: { id: "t", name: "Hearth & Co." }, project: null })).toEqual({ lead: "Suggested for", place: "Hearth & Co." });
  });

  it("says what a save replaced", () => {
    expect(wasLine("Launch day is December 29, 2026.", "Launch day is December 15, 2026.")).toBe("was December 15");
    expect(wasLine("Captions use sentence case.", "Captions use Title Case.")).toBe("was “Captions use Title Case”");
    expect(wasLine("Anything", null)).toBeNull();
    expect(trimFact(" Launch day is Dec 29. ")).toBe("Launch day is Dec 29");
  });
});

describe("Recently remembered", () => {
  it("shows the newest 5 and counts the rest", () => {
    const items: RecentMemory[] = Array.from({ length: 7 }, (_, index) => ({
      memory: memory({ id: `m_${index}` }),
      savedAt: new Date(NOW.getTime() - index * 3_600_000).toISOString(),
      where: { chatId: null, taskId: null, runId: null },
      action: "saved",
    }));
    const { shown, more } = recentRows([...items].reverse());
    expect(shown.map((item) => item.memory.id)).toEqual(["m_0", "m_1", "m_2", "m_3", "m_4"]);
    expect(more).toBe(2);
  });
});

describe("Forget everything", () => {
  it("says how many go, Past included", () => {
    expect(forgetAllText("Fernway", 24, 9)).toEqual({
      title: "Forget everything Otterflo remembers for Fernway?",
      body: "24 memories and 9 in Past. Agents stop using them now. You can restore them from the file's history.",
      action: "Forget 33 memories",
    });
    expect(forgetAllText("you", 1, 0).body.startsWith("1 memory.")).toBe(true);
    expect(memoriesCount(1)).toBe("1 memory");
  });
});

describe("which MEMORY.md files are memory", () => {
  const isProject = (folder: string) => folder === "/Fernway/Projects/Spring launch";

  it("takes a teamspace's top, Private's top and a project's folder, in any case", () => {
    expect(isMemoryFilePath("/Fernway/MEMORY.md")).toBe(true);
    expect(isMemoryFilePath("/Fernway/memory.md")).toBe(true);
    expect(isMemoryFilePath("/Private/MEMORY.md")).toBe(true);
    expect(isMemoryFilePath("/Fernway/Projects/Spring launch/MEMORY.md", isProject)).toBe(true);
  });

  it("leaves every other one an ordinary file", () => {
    expect(isMemoryFilePath("/Fernway/Notes/MEMORY.md", isProject)).toBe(false);
    expect(isMemoryFilePath("/MEMORY.md")).toBe(false);
    expect(isMemoryFilePath("/Fernway/NOTES.md")).toBe(false);
  });

  it("knows a file's part by its first folder", () => {
    expect(memoryFilePlace("/Fernway/MEMORY.md")).toEqual({ team: "Fernway", private: false });
    expect(memoryFilePlace("/Private/MEMORY.md")).toEqual({ team: null, private: true });
  });
});

describe("the metadata comment", () => {
  it("reads its pairs, forgiving a broken one", () => {
    expect(readMetadata("<!-- id=m_7q2x9k4d1w since=2026-12-08 kind=date -->")).toEqual({ id: "m_7q2x9k4d1w", since: "2026-12-08", kind: "date" });
    expect(readMetadata("<!-- id=m_1 broken since=2026-12-01")).toEqual({ id: "m_1", since: "2026-12-01" });
  });

  it("tells Otterflo's comments from others", () => {
    expect(isMemoryComment("<!-- id=m_7q2x9k4d1w since=2026-12-08 -->")).toBe(true);
    expect(isMemoryComment("<!-- id=h_3f2a since=2026-12-08 -->")).toBe(true);
    expect(isMemoryComment("<!-- a note -->")).toBe(false);
  });

  it("writes a file from its rows, as Otterflo writes it", () => {
    const text = memoryFileText({
      facts: [memory({ confirmedBy: [{ userId: "u_51c", name: "Sam Taylor" }], replaces: "m_9d1x7e4t2b" })],
      past: [memory({ id: "m_9d1x7e4t2b", text: "Launch day is December 15, 2026.", since: "2026-11-02", until: "2026-12-08", source: null })],
    });
    expect(text).toContain("# What Otterflo remembers");
    expect(text).toContain("- Launch day is December 29, 2026. <!-- id=m_7q2x9k4d1w since=2026-12-08 source=run:r1 confirmedBy=user:u_51c kind=date replaces=m_9d1x7e4t2b -->");
    expect(text).toContain("## Past\n\n- Launch day is December 15, 2026. <!-- id=m_9d1x7e4t2b since=2026-11-02 until=2026-12-08 kind=date -->");
  });
});
