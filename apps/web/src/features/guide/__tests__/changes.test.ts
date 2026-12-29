import { describe, expect, it } from "vitest";
import type { InstructionVersion } from "@/features/instructions/types";
import type { RecentMemory } from "@/features/memory/types";
import type { SkillChange } from "@/features/skills/types";
import type { Version } from "@/lib/storage/types";
import { changedText, changePlace, memoryChanges, newestChanges, notesChanges, skillChanges, storedChanges, wordCounts } from "../changes";

const ME = "u_blake";
const otterflo = { id: "otterflo", name: "Otterflo" };
const sales = { id: "t_sales", name: "Sales" };

const version = (number: number, content: string, over: Partial<InstructionVersion> = {}): InstructionVersion => ({
  version: number,
  content,
  reason: null,
  restoredFrom: null,
  createdAt: `2026-12-0${number}T09:00:00.000Z`,
  createdBy: { userId: "u_sam", name: "Sam Taylor", agent: null, device: null, runId: null, connectionId: null },
  approvedBy: null,
  ...over,
});

const memory = (id: string, over: object = {}, item: Partial<RecentMemory> = {}): RecentMemory =>
  ({ memory: { id, text: `Fact ${id}`, scope: "workspace", team: null, project: null, addedBy: { userId: "u_sam", name: "Sam Taylor", agent: otterflo }, ...over }, savedAt: "2026-12-05T10:00:00.000Z", where: {}, action: "saved", ...item }) as RecentMemory;

const skill = (over: Partial<SkillChange> = {}): SkillChange => ({ skill: { id: "s", title: "Launch email", scope: "team", team: sales, project: null }, change: "improved", by: { userId: ME, name: "Blake Parker", agent: otterflo }, reason: null, at: "2026-12-06T10:00:00.000Z", canUndo: true, ...over }) as SkillChange;

describe("the versions of How we work", () => {
  const changes = storedChanges("workspace", "How we work", [version(3, "a", { restoredFrom: 1 }), version(2, "a\nb"), version(1, "a")], ME);

  it("say what was done, by whom, and what it was before", () => {
    expect(changes.map(({ title, before, isNewest }) => [title, before, isNewest])).toEqual([
      ["Went back to an earlier version of How we work", 2, true],
      ["Changed How we work", 1, false],
      ["Wrote How we work", null, false],
    ]);
    expect(changes[1]!.texts).toEqual({ before: "a", after: "a\nb" });
    expect(changes[2]!.texts).toEqual({ before: "", after: "a" });
    expect(changes[0]!.by.text).toBe("Sam Taylor");
  });

  it("say who approved one and the computer an agent wrote it from", () => {
    const from = { createdBy: { userId: "u_sam", name: "Sam Taylor", agent: { id: "claude-code", name: "Claude Code" }, device: "Sam's Mac", runId: null, connectionId: null }, approvedBy: { userId: ME, name: "Blake Parker" }, reason: "We changed it in December." };
    const [change, first] = storedChanges("workspace", "How we work", [version(2, "a\nb", from), version(1, "a")], ME);
    expect([change!.by.text, change!.reason, change!.facts]).toEqual(["Claude Code, for Sam", "We changed it in December.", ["Approved by Blake Parker", "On Sam's Mac"]]);
    expect(first!.facts).toEqual([]);
  });

  it("leave out the server's own words for one that went back", () => {
    const [change] = storedChanges("workspace", "How we work", [version(3, "a", { restoredFrom: 1, reason: "Restored version 1." })], ME);
    expect(change!.reason).toBeNull();
  });

  it("don't guess what stood before the oldest one that was read", () => {
    const [only] = storedChanges("workspace", "How we work", [version(7, "a")], ME);
    expect([only!.before, only!.texts]).toEqual([6, null]);
  });
});

describe("a team folder's notes", () => {
  const saved = (number: number, at: string, over: object = {}) => ({ version: number, createdAt: at, createdBy: { userId: "u_sam", name: "Sam Taylor", agent: null, runId: null }, size: 1, ...over }) as unknown as Version;

  it("take saves close together as one change, against what was there before all of them", () => {
    const changes = notesChanges([saved(4, "2026-12-08T09:10:00.000Z"), saved(3, "2026-12-08T09:05:00.000Z"), saved(2, "2026-12-02T09:00:00.000Z"), saved(1, "2026-12-01T09:00:00.000Z")], ME);
    expect(changes.map(({ version: number, before, title }) => [number, before, title])).toEqual([
      [4, 2, "Changed the notes"],
      [2, 1, "Changed the notes"],
      [1, null, "Wrote the notes"],
    ]);
  });
});

describe("what agents remembered and learned to do", () => {
  it("leaves out what only waits for a yes", () => {
    expect(memoryChanges([memory("a"), memory("b", {}, { action: "suggested" })], null, ME).map(({ key }) => key)).toEqual(["memory:a"]);
  });

  it("is a place's own, with its projects'", () => {
    const items = [memory("a"), memory("b", { scope: "team", team: sales }), memory("c", { scope: "project", team: sales, project: { id: "p", name: "January release" } })];
    expect(memoryChanges(items, { scope: "team", teamId: "t_sales" }, ME).map(({ key }) => key)).toEqual(["memory:b", "memory:c"]);
    expect(memoryChanges(items, { scope: "workspace" }, ME).map(({ key }) => key)).toEqual(["memory:a"]);
    expect(memoryChanges(items, null, ME).map((change) => changePlace(change, "Acme"))).toEqual(["Acme", "Sales", "January release"]);
  });

  it("says who it was for, and what was done to a skill", () => {
    const [change] = skillChanges([skill()], null, ME);
    expect([change!.title, change!.by.text, changePlace(change!, "Acme")]).toEqual(["Improved Launch email", "Otterflo, for you", "Sales"]);
    expect(memoryChanges([memory("a")], null, ME)[0]!.by.text).toBe("Otterflo, for Sam");
  });

  it("stands with the texts' versions, the newest first", () => {
    const all = newestChanges(storedChanges("workspace", "How we work", [version(4, "a")], ME), memoryChanges([memory("a")], null, ME), skillChanges([skill()], null, ME));
    expect(all.map(({ what }) => what)).toEqual(["skill", "memory", "text"]);
  });
});

describe("a text after a change", () => {
  const said = (before: string, after: string) => changedText(before, after).map((parts) => parts.map(({ text, mark }) => (mark === "added" ? `[+${text}]` : mark === "removed" ? `[-${text}]` : text)).join(""));

  it("marks the words of a line that says something else now", () => {
    expect(said("We write.\nWe use last names.\nWe ask.", "We write.\nWe use first names.\nWe ask.")).toEqual(["We write.", "We use [-last][+first] names.", "We ask."]);
  });

  it("marks whole lines that came or went, and one that was written anew as both", () => {
    expect(said("One.\nTwo.", "One.\nTwo.\nThree.")).toEqual(["One.", "Two.", "[+Three.]"]);
    expect(said("One.\nTwo.\nThree.", "One.\nThree.")).toEqual(["One.", "[-Two.]", "Three."]);
    expect(said("Always call.", "Never write to anyone at night.")).toEqual(["[-Always call.]", "[+Never write to anyone at night.]"]);
  });

  it("keeps empty lines, and marks nothing in a text that is the same", () => {
    expect(said("One.\n\nTwo.", "One.\n\nTwo.")).toEqual(["One.", "", "Two."]);
    expect(said("", "One.\n\nTwo.\n")).toEqual(["[+One.]", "", "[+Two.]"]);
  });

  it("counts the words that went and came", () => {
    expect(wordCounts("We use last names.", "We use first names, always.")).toEqual({ removed: 1, added: 2 });
    expect(wordCounts("Same.", "Same.")).toEqual({ removed: 0, added: 0 });
  });
});
