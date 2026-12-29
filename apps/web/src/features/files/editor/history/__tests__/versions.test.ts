import { describe, expect, it } from "vitest";
import type { Author, Version } from "@/lib/storage/types";
import { changeWith, fileChanges, kindOf, sinceThen } from "../versions";
import { versionWords } from "../version-words";

const alex: Author = { userId: "alex", name: "Alex Morgan" };
const riley: Author = { userId: "riley", name: "Riley Moore" };
const otterflo = (runId: string, person = alex): Author => ({ ...person, agent: { id: "otterflo", name: "Otterflo" }, runId });

const version = (number: number, at: string, createdBy = alex, rest: Partial<Version> = {}): Version => ({
  nodeId: "node",
  version: number,
  size: 10,
  contentHash: `hash-${number}`,
  mediaType: "text/markdown",
  createdAt: new Date(at).toISOString(),
  createdBy,
  restoredFrom: null,
  ...rest,
});

const now = new Date("2026-12-28T12:00:00");
const changes = (versions: Version[]) => fileChanges(versions, { nodeId: "node", path: "/Development/roadmap.md", me: "alex", now });

describe("a file's changes", () => {
  it("puts what one person typed in one go into one, from the version before it", () => {
    const [newest, first] = changes([version(1, "2026-12-25T09:00:00"), version(2, "2026-12-28T10:00:00", riley), version(3, "2026-12-28T10:05:00", riley), version(4, "2026-12-28T10:20:00", riley)]);
    expect(newest).toMatchObject({ key: "2", title: "Changed", by: { text: "Riley Moore" }, isNewest: true, change: { kind: "changed", from: 1, to: 4 } });
    expect(newest!.before?.version).toBe(1);
    expect(newest!.newest.version).toBe(4);
    expect(first).toMatchObject({ key: "1", title: "New page", by: { text: "You" }, isNewest: false, before: null, change: { kind: "made", from: null, to: 1 } });
  });

  it("keeps its key while it goes on", () => {
    const before = [version(1, "2026-12-25T09:00:00"), version(2, "2026-12-28T10:00:00", riley)];
    expect(changes([...before, version(3, "2026-12-28T10:05:00", riley)])[0]!.key).toBe(changes(before)[0]!.key);
  });

  it("has each run of an agent as one, whoever it worked for", () => {
    const list = changes([
      version(1, "2026-12-28T08:00:00"),
      version(2, "2026-12-28T09:00:00", otterflo("one")),
      version(3, "2026-12-28T10:30:00", otterflo("one")),
      version(4, "2026-12-28T10:31:00", otterflo("two", riley)),
    ]);
    expect(list.map(({ key, by }) => [key, by.text])).toEqual([
      ["4", "Otterflo, for Riley"],
      ["2", "Otterflo, for you"],
      ["1", "You"],
    ]);
  });

  it("says which version the file went back to", () => {
    const versions = [version(1, "2026-12-25T18:35:00"), version(2, "2026-12-28T10:00:00"), version(3, "2026-12-28T10:01:00", alex, { restoredFrom: 1 }), version(4, "2026-12-28T10:02:00", alex, { restoredFrom: 2 })];
    expect(changes(versions).map(({ title }) => title)).toEqual(["Went back to 10:00 AM", "Went back to Friday, 6:35 PM", "Changed", "New page"]);
    expect(changes([version(9, "2026-12-28T10:01:00", alex, { restoredFrom: 3 })])[0]!.title).toBe("Went back to an earlier version");
  });

  it("finds the change a version belongs to", () => {
    const list = changes([version(1, "2026-12-25T09:00:00"), version(2, "2026-12-28T10:00:00", riley), version(3, "2026-12-28T10:05:00", riley)]);
    expect(changeWith(list, 2)?.key).toBe("2");
    expect(changeWith(list, 3)?.key).toBe("2");
    expect(changeWith(list, 1)?.key).toBe("1");
    expect(changeWith(list, 9)).toBeNull();
    expect(changeWith(list, null)).toBeNull();
  });

  it("sets what was there before a change beside what is there now", () => {
    const [newest, older] = changes([version(1, "2026-12-25T09:00:00"), version(2, "2026-12-28T10:00:00", riley), version(3, "2026-12-28T11:00:00")]);
    const both = sinceThen(older!, newest!);
    expect(both).toMatchObject({ sinceThen: true, title: "Before this change, and now", by: { text: "Riley Moore" }, change: { from: 1, to: 3 } });
    expect([both.before?.version, both.newest.version]).toEqual([1, 3]);
  });

  it("takes a version for what it was, not for what the file is now", () => {
    const pdf = { name: "plan.pdf" };
    expect(kindOf(pdf, { mediaType: "application/pdf" })).toBe("pdf");
    // So it shows as text, never in the frame a PDF has.
    expect(kindOf(pdf, { mediaType: "text/html" })).toBe("text");
  });
});

const nobody = () => null;
const words = (path: string, before: string | null, after: string | null, nameOf: (ref: string) => string | null = nobody) =>
  versionWords({ nodeId: "node", path, kind: "changed", from: 1, to: 2 }, { before, after }, nameOf);
const chips = ({ words: found }: ReturnType<typeof words>) => found.map(({ text, mark }) => `${mark === "removed" ? "-" : mark === "added" ? "+" : ""}${text}`);

describe("what a line of a file's History says", () => {
  it("has the words themselves when they are few", () => {
    const result = words("/launch.md", "# Launch\n\n## Pricing\n\nIt is $120 a year.", "# Launch\n\n## Pricing\n\nIt is $12 a month.");
    expect(result.title).toBe("1 change · Pricing");
    expect(chips(result)).toEqual(["-$120 a year", "+$12 a month"]);
    expect(result.came).toBe("$12 a month");
  });

  it("starts and ends each piece at a word, and shows marks only when nothing else changed", () => {
    const line = (was: string, is: string) => chips(words("/launch.md", was, is));
    expect(line("It works.", "It works, for seven customers.")).toEqual(["+for seven customers"]);
    expect(line("It works (in January, too).", "It works.")).toEqual(["-(in January, too)"]);
    expect(line("Is it done?", "Is it done? Not yet!")).toEqual(["+Not yet!"]);
    expect(line("Ship it Friday", "Ship it, Friday")).toEqual(["+,"]);
    expect(chips(words("/steps.ts", "run(one);", "run(one, two);"))).toEqual(["+two"]);
  });

  it("counts them when they are many", () => {
    const long = "One line each, short enough to read in one breath and still say what it does for the team.";
    const result = words("/launch.md", `# Launch\n\n${long}\n\nThe end.`, "# Launch\n\nOne line each.\n\nThe end.\n\nAnd a new line about nothing in particular, which takes a while.");
    expect(chips(result)).toEqual(["-16 words", "+12 words"]);
  });

  it("counts lines that only moved without a color", () => {
    expect(chips(words("/a.md", "One\n\nTwo\n\nThree\n\nFour is a longer line, so that it isn't the one that moved", "Two\n\nThree\n\nFour is a longer line, so that it isn't the one that moved\n\nOne"))).toEqual(["+Moved"]);
  });

  it("counts lines of code, and has the words of one that changed a little", () => {
    expect(chips(words("/a.ts", "const a = 1;\nconst b = 2;", "const a = 1;\nconst b = 3;"))).toEqual(["-2", "+3"]);
    expect(chips(words("/a.ts", "one\ntwo\nthree", "one\n2\n3\n4"))).toEqual(["-2 lines", "+3 lines"]);
  });

  it("has the value of one cell", () => {
    const result = words("/stock.csv", "Name,Stock\nTowels,24\nMugs,60", "Name,Stock\nTowels,24\nMugs,80");
    expect(chips(result)).toEqual(["-60", "+80"]);
  });

  it("names the rows of a sheet that came and went when they are few, else counts them", () => {
    const sheet = (...rows: string[]) => ["Name,Stock", "Towels,24", ...rows].join("\n");
    expect(chips(words("/stock.csv", sheet("Pots,4"), sheet("Bowls,8")))).toEqual(["-Pots", "+Bowls"]);
    expect(chips(words("/stock.csv", sheet("Mugs,60", "Pots,4"), sheet("Mugs,80", "Bowls,8", "Plates,9")))).toEqual(["-1 row", "+2 rows"]);
    const added = words("/stock.csv", sheet(), sheet("Bowls,8", "Plates,9", "Forks,90"));
    expect([added.title, chips(added)]).toEqual(["3 rows added", []]);
  });

  it("calls a change of a task what was set about it", () => {
    const task = (fields: string, body = "Write it.") => `---\ntitle: Ship it\n${fields}\n---\n\n${body}\n`;
    const names = (ref: string) => (ref === "user:sam" ? "Sam Taylor" : null);
    const change = (before: string, after: string) => words("/Development/Tasks/DEV-1.md", before, after, names);
    expect(change(task("status: todo"), task("status: done"))).toMatchObject({ title: "Moved to Done", words: [] });
    expect(change(task("status: todo"), task("status: done\nassignee: user:sam")).title).toBe("Moved to Done · Assigned to Sam Taylor");
    expect(change(task("status: todo\npriority: high\nlabels: [bug]"), task("status: todo")).title).toBe("Priority High taken off · Label bug taken off");
    const both = change(task("status: todo"), task("status: done", "Write it all."));
    expect(both.title).toBe("Moved to Done");
    expect(chips(both)).toEqual(["+all"]);
    expect(change(task("status: todo"), task("status: todo", "Write it.\n\n## Notes\n\nSoon.")).title).toBe("1 change");
  });

  it("says nothing about words it can't read", () => {
    expect(words("/launch.md", null, "Text")).toEqual({ title: null, words: [], came: "" });
    expect(words("/launch.md", "Text", null)).toEqual({ title: null, words: [], came: "" });
    expect(words("/photo.png", null, null)).toEqual({ title: "New version", words: [], came: "" });
  });
});
