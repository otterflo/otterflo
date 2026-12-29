import { describe, expect, it } from "vitest";
import type { Change } from "../change";
import { changeEntries, visitLine, type ChangeDay, type ChangedThing, type ChangeEntry, type FilesEntry, type HomeAnswer } from "../change-entries";
import { entryWords, ownTitle } from "../entry-words";
import { joinPages, type HistoryAnswer, type HistoryRepoChange, type HistoryRoutineChange, type HistoryRun } from "../history-answer";
import { alex, FakeLog, mover, randomLog, riley, runOf, sam, type By } from "./fake-log";

/** Chicago is six hours behind in winter: 15:00 there is 9:00 in the morning. */
const timeZone = "America/Chicago";
const me = alex.userId;

const NOTHING: HistoryAnswer = { since: null, changes: [], runs: [], repoChanges: [], routineChanges: [], nextCursor: null };
const TREE = new FakeLog().tree();

/** The days both pages show for this log. They have to be the same. */
function daysOf(log: FakeLog, { runs = [], zone = timeZone }: { runs?: HistoryRun[]; zone?: string } = {}): ChangeDay[] {
  const options = { tree: log.tree(), me, timeZone: zone };
  const inHistory = changeEntries({ ...joinPages(log.history()), runs }, options);
  const onHome = changeEntries({ ...log.home(), runs: runs.map((run) => ({ ...run, state: null })) }, options);
  const bare = (days: ChangeDay[]) => days.map((day) => ({ ...day, entries: day.entries.map((entry) => ({ ...entry, run: null })) }));
  expect(bare(onHome)).toEqual(bare(inHistory));
  return inHistory;
}

/** The one list that isn't split by day, which has to be the same from both answers too. */
function joinedOf(log: FakeLog, runs: HistoryRun[] = []): FilesEntry[] {
  const options = { tree: log.tree(), me, joined: true };
  const bare = (days: ChangeDay[]) => days.map((day) => ({ ...day, entries: day.entries.map((entry) => ({ ...entry, run: null })) }));
  const inHistory = changeEntries({ ...joinPages(log.history()), runs }, options);
  const onHome = changeEntries({ ...log.home(), runs: runs.map((run) => ({ ...run, state: null })) }, options);
  expect(bare(onHome)).toEqual(bare(inHistory));
  expect(onHome.length).toBeLessThanOrEqual(1);
  return onHome.flatMap(({ entries }) => entries) as FilesEntry[];
}

const entriesOf = (log: FakeLog, options?: Parameters<typeof daysOf>[1]) => daysOf(log, options).flatMap(({ entries }) => entries);
const filesOf = (log: FakeLog, options?: Parameters<typeof daysOf>[1]) => entriesOf(log, options) as FilesEntry[];

const versions = ({ from, to }: Change) => `${from ?? "new"}→${to ?? "?"}`;
/** "Riley Moore changed pricing.md 1→3". */
const lineOf = (entry: ChangeEntry) => {
  if (entry.kind !== "files") return `${entry.by.text}: ${entry.title}`;
  const saves = entry.things.flatMap(({ changes }) => changes.filter(({ kind }) => kind === "made" || kind === "changed").map(versions));
  return [entry.by.text, entry.happened, entry.title, ...(entry.things.length === 1 ? saves : [])].join(" ");
};
const linesOf = (log: FakeLog, options?: Parameters<typeof daysOf>[1]) => entriesOf(log, options).map(lineOf);

const run = (id: string, more: Partial<HistoryRun> = {}): HistoryRun => ({
  id,
  kind: "chat",
  status: "finished",
  agent: { id: "otterflo", name: "Otterflo" },
  person: { userId: alex.userId, name: alex.name },
  chatId: `chat-${id}`,
  taskId: null,
  routine: null,
  finishedAt: null,
  ...more,
});

describe("what a person does", () => {
  it("is one line for a thing until they pause for more than half an hour", () => {
    const log = new FakeLog().had("pricing", "Marketing", "pricing.md");
    log.save(riley, "pricing").later(20).save(riley, "pricing").later(30).save(riley, "pricing").later(31).save(riley, "pricing");
    expect(linesOf(log)).toEqual(["Riley Moore changed pricing.md 4→5", "Riley Moore changed pricing.md 1→4"]);
  });

  it("stays one line when someone else saved in between, and holds none of their words", () => {
    const log = new FakeLog().had("pricing", "Marketing", "pricing.md");
    log.save(riley, "pricing").later(5).save(sam, "pricing").later(5).save(riley, "pricing").later(1).save(riley, "pricing");
    expect(linesOf(log)).toEqual(["Riley Moore changed pricing.md 3→5 1→2", "Sam Taylor changed pricing.md 2→3"]);
  });

  it("starts another line where someone else changed what they made, so undoing the change leaves the file", () => {
    const log = new FakeLog();
    log.make(alex, "company", "Marketing", "company.md").later(1).save(alex, "company").later(1).save(mover, "company").later(5).save(alex, "company");
    const lines = filesOf(log).filter(({ by }) => by.kind === "you");
    expect(lines.map(lineOf)).toEqual(["You changed company.md 3→4", "You made company.md new→2"]);
    expect(lines.map(({ undo }) => undo.map(({ kind }) => kind))).toEqual([["changed"], ["made"]]);
  });

  it("keeps saves from two of their computers in one line, each to be undone by itself", () => {
    const onMac: By = { ...riley, device: "Riley's Mac" };
    const log = new FakeLog().had("pricing", "Marketing", "pricing.md").save(riley, "pricing").later(5).save(onMac, "pricing");
    const [entry, ...others] = filesOf(log);
    expect(others).toEqual([]);
    expect(entry!.undo.map(versions)).toEqual(["2→3", "1→2"]);
  });

  it("goes over a rename: what was typed before it and after it is one change", () => {
    const log = new FakeLog().had("pricing", "Marketing", "pricing.md");
    log.save(riley, "pricing").later(5).rename(riley, "pricing", "Pricing 2027.md").later(5).save(riley, "pricing");
    const [entry, ...others] = filesOf(log);
    expect(others).toEqual([]);
    expect(lineOf(entry!)).toBe("Riley Moore changed Pricing 2027.md 1→3");
    expect(entry!.undo).toEqual([
      expect.objectContaining({ nodeId: "pricing", kind: "changed", from: 1, to: 3 }),
      expect.objectContaining({ nodeId: "pricing", kind: "moved", before: { parentId: "Marketing", name: "pricing.md", path: "/Marketing/pricing.md" }, after: { parentId: "Marketing", name: "Pricing 2027.md", path: "/Marketing/Pricing 2027.md" } }),
    ]);
  });

  it("is the reader's own as You, and keeps a name that isn't known quiet", () => {
    const log = new FakeLog().had("plan", "Marketing", "plan.md").save(alex, "plan").later(1).save({ ...riley, userId: "u_gone", name: " " }, "plan");
    expect(entriesOf(log).map(({ by }) => [by.kind, by.text])).toEqual([["person", "Someone"], ["you", "You"]]);
  });

  it("starts and ends with its first and its last save", () => {
    const log = new FakeLog("2026-12-26T15:00:00.000Z").had("plan", "Marketing", "plan.md").save(riley, "plan").later(25).save(riley, "plan");
    expect(entriesOf(log)[0]).toMatchObject({ startedAt: "2026-12-26T15:00:00.000Z", at: "2026-12-26T15:25:00.000Z" });
  });

  it("keeps its key while it goes on", () => {
    const log = new FakeLog().had("plan", "Marketing", "plan.md").save(riley, "plan");
    const { key } = entriesOf(log)[0]!;
    log.later(5).save(riley, "plan").later(5).rename(riley, "plan", "The plan.md").later(5).save(riley, "plan");
    expect(entriesOf(log).map((entry) => entry.key)).toEqual([key]);
  });
});

describe("files added in one go", () => {
  const photos = (count: number, by: By = riley) => {
    const log = new FakeLog().makeFolder(by, "Photos", "Marketing");
    for (let index = 1; index <= count; index += 1) log.later(1).make(by, `p${index}`, "Photos", `photo ${index}.png`);
    return log;
  };

  it("are one line from three on, named by their folder", () => {
    expect(linesOf(photos(2))).toEqual(["Riley Moore made photo 2.png new→1", "Riley Moore made photo 1.png new→1"]);
    const [entry, ...others] = filesOf(photos(12));
    expect(others).toEqual([]);
    expect(entry).toMatchObject({ happened: "made", title: "12 files in Photos", folder: { id: "Photos", name: "Photos", path: "/Marketing/Photos" } });
    expect(entry!.things).toHaveLength(12);
  });

  it("take their folder along when they are undone, if it came with them", () => {
    const [entry] = filesOf(photos(3));
    expect(entry!.undo.map(({ nodeId, kind }) => `${kind} ${nodeId}`)).toEqual(["made p3", "made p2", "made p1", "made Photos"]);
    const log = new FakeLog().hadFolder("Photos", "Marketing").make(riley, "a", "Photos", "a.png").make(riley, "b", "Photos", "b.png").make(riley, "c", "Photos", "c.png");
    expect(filesOf(log)[0]!.undo.map(({ nodeId }) => nodeId)).toEqual(["c", "b", "a"]);
  });

  it("aren't one line in different folders, by different people, or long apart", () => {
    const log = new FakeLog().hadFolder("Photos", "Marketing");
    log.make(riley, "a", "Photos", "a.png").make(riley, "b", "Marketing", "b.png").make(sam, "c", "Photos", "c.png").later(31).make(riley, "d", "Photos", "d.png").make(riley, "e", "Photos", "e.png");
    expect(filesOf(log).map(({ title }) => title)).toEqual(["e.png", "d.png", "c.png", "b.png", "a.png"]);
  });

  it("read the same when they are moved, deleted or brought back together", () => {
    const start = () => {
      const log = new FakeLog().hadFolder("Launch", "Marketing");
      for (const name of ["a", "b", "c"]) log.had(name, "Marketing", `${name}.md`);
      return log;
    };
    const each = (log: FakeLog, act: (id: string) => void) => {
      for (const id of ["a", "b", "c"]) act(id);
      return filesOf(log).map(({ happened, title }) => `${happened} ${title}`);
    };
    const moved = start();
    expect(each(moved, (id) => moved.move(riley, id, "Launch"))).toEqual(["moved 3 files in Launch"]);
    const deleted = start();
    expect(each(deleted, (id) => deleted.remove(riley, id))).toEqual(["deleted 3 files"]);
    deleted.later(60);
    expect(each(deleted, (id) => deleted.bringBack(riley, id))).toEqual(["back 3 files", "deleted 3 files"]);
  });
});

describe("what comes and goes", () => {
  it("isn't shown when it was made and deleted in one go", () => {
    const log = new FakeLog().make(riley, "tmp", "Marketing", "tmp.md").later(3).save(riley, "tmp").later(5).remove(riley, "tmp");
    expect(linesOf(log)).toEqual([]);
  });

  it("is shown twice when it was there for a while", () => {
    const log = new FakeLog().make(riley, "notes", "Marketing", "notes.md").later(300).remove(riley, "notes");
    expect(linesOf(log)).toEqual(["Riley Moore deleted notes.md", "Riley Moore made notes.md new→1"]);
    expect(filesOf(log).map(({ things }) => things[0]!.gone)).toEqual([true, true]);
  });

  it("is shown when someone else had worked on it", () => {
    const log = new FakeLog().make(riley, "notes", "Marketing", "notes.md").later(3).save(sam, "notes").later(3).remove(riley, "notes");
    expect(linesOf(log)).toEqual(["Riley Moore deleted notes.md", "Sam Taylor changed notes.md 1→2"]);
  });

  it("says that a deleted thing is back, and that an older version is", () => {
    const log = new FakeLog().had("plan", "Marketing", "plan.md", 4).remove(riley, "plan").later(5).bringBack(alex, "plan").later(5).goBack(sam, "plan");
    expect(entriesOf(log).map((entry) => (entry as FilesEntry).happened)).toEqual(["earlier", "back", "deleted"]);
    expect(filesOf(log).map(({ undo }) => undo.map(({ kind, from, to }) => [kind, from, to]))).toEqual([[["changed", 4, 5]], [["made", 4, 4]], [["deleted", null, null]]]);
  });

  it("has nothing to undo when the same person brought it back", () => {
    const log = new FakeLog().had("plan", "Marketing", "plan.md", 4).remove(riley, "plan").later(2).bringBack(riley, "plan");
    expect(filesOf(log)).toMatchObject([{ happened: "back", undo: [] }]);
    log.later(2).save(riley, "plan");
    expect(filesOf(log)[0]!.undo.map(({ kind, from, to }) => [kind, from, to])).toEqual([["changed", 4, 5]]);
  });

  it("brings a deleted file back as it was then, whatever was done to it right before", () => {
    const log = new FakeLog().had("plan", "Marketing", "plan.md").save(riley, "plan").later(2).remove(riley, "plan");
    expect(filesOf(log)[0]).toMatchObject({ happened: "deleted", undo: [{ nodeId: "plan", kind: "deleted" }] });
    expect(filesOf(log)[0]!.undo).toHaveLength(1);
  });

  it("leaves out what the reader can't see, and hidden files", () => {
    const log = new FakeLog().root("Finance").had("salary", "Marketing", "salary.md").hadFolder(".otterflo", "Marketing").had("state", ".otterflo", "state.json").had("env", "Marketing", ".env");
    log.save(riley, "salary").save(riley, "state").save(riley, "env").later(1).move(riley, "salary", "Finance").save(riley, "salary");
    log.closed.add("Finance");
    expect(linesOf(log)).toEqual([]);
  });

  it("shows only the folder when a folder was deleted", () => {
    const log = new FakeLog().hadFolder("Launch", "Marketing").had("brief", "Launch", "brief.md").save(sam, "brief").later(1).remove(riley, "Launch");
    expect(linesOf(log)).toEqual(["Riley Moore deleted Launch"]);
    expect(filesOf(log)[0]!.things[0]).toMatchObject({ kind: "folder", gone: true, path: "/Marketing/Launch" });
  });
});

describe("folders", () => {
  it("aren't shown for being made, and are when they get another name or place, go, or come back", () => {
    const log = new FakeLog().root("Sales").makeFolder(riley, "New", "Marketing").later(40);
    expect(linesOf(log)).toEqual([]);
    log.rename(riley, "New", "Launch").later(40).move(riley, "New", "Sales").later(40).remove(riley, "New").later(40).bringBack(sam, "New");
    expect(filesOf(log).map(({ happened, title, things, undo }) => [happened, title, things[0]!.kind, undo.map(({ kind }) => kind)])).toEqual([
      ["back", "Launch", "folder", []],
      ["deleted", "Launch", "folder", ["deleted"]],
      ["moved", "Launch", "folder", ["moved"]],
      ["renamed", "Launch", "folder", ["moved"]],
    ]);
  });
});

describe("what a run does", () => {
  it("is one line for a thing, however long it takes", () => {
    const by = runOf("r1");
    const log = new FakeLog().had("plan", "Marketing", "plan.md").save(by, "plan").later(100).save(by, "plan").later(5).save(sam, "plan").later(5).save(by, "plan");
    expect(linesOf(log)).toEqual(["Otterflo, for you changed plan.md 4→5 1→3", "Sam Taylor changed plan.md 3→4"]);
  });

  it("is a line for each thing up to three, and one line from four on", () => {
    const by = runOf("r1", riley);
    const log = new FakeLog().hadFolder("Launch", "Marketing").hadFolder("Drafts", "Launch");
    log.make(by, "a", "Launch", "a.md").make(by, "b", "Drafts", "b.md").had("c", "Launch", "c.md").save(by, "c");
    expect(linesOf(log)).toEqual(["Otterflo, for Riley changed c.md 1→2", "Otterflo, for Riley made b.md new→1", "Otterflo, for Riley made a.md new→1"]);
    log.later(1).make(by, "d", "Launch", "d.md");
    const [entry, ...others] = filesOf(log);
    expect(others).toEqual([]);
    expect(entry).toMatchObject({ happened: "changed", title: "4 files in Launch", folder: { id: "Launch" } });
    expect(entry!.things.map(({ name, happened }) => `${happened} ${name}`)).toEqual(["made d.md", "changed c.md", "made b.md", "made a.md"]);
  });

  it("names the things as people do, and never the team folder, which stands beside the line", () => {
    const by = runOf("r1");
    const four = (setUp: (log: FakeLog) => FakeLog, name: (index: number) => string, folder: string) => {
      const log = setUp(new FakeLog());
      for (let index = 1; index <= 4; index += 1) log.make(by, `n${index}`, folder, name(index));
      return filesOf(log)[0]!.title;
    };
    expect(four((log) => log, (index) => `page ${index}.md`, "Marketing")).toBe("4 files");
    expect(four((log) => log.hadFolder("tasks", "Marketing"), (index) => `MKT-${index} Do it.md`, "tasks")).toBe("4 tasks");
    expect(four((log) => log.hadFolder("Launch", "Marketing").hadFolder("tasks", "Launch"), (index) => `MKT-${index} Do it.md`, "tasks")).toBe("4 tasks in Launch");
    const log = new FakeLog();
    for (const name of ["One", "Two", "Three"]) log.hadFolder(name, "Marketing").rename(by, name, `${name}!`);
    log.make(by, "plan", "Marketing", "plan.md");
    expect(filesOf(log)[0]!.title).toBe("4 files and folders");
    log.hadFolder("Four", "Marketing").rename(by, "Four", "Four!").remove(riley, "plan");
    expect(filesOf(log).map(({ title }) => title)).toContain("5 files and folders");
  });

  it("counts a thousand things as every other count in the app does", () => {
    const log = new FakeLog().hadFolder("Photos", "Marketing");
    for (let index = 1; index <= 1200; index += 1) log.make(runOf("r1"), `p${index}`, "Photos", `photo ${index}.png`);
    expect(filesOf(log)[0]!.title).toBe("1,200 files in Photos");
  });

  it("doesn't show what it made and deleted again, even after midnight", () => {
    const by = runOf("r1");
    const log = new FakeLog("2026-12-27T05:50:00.000Z").make(by, "tmp", "Marketing", "tmp.csv").had("plan", "Marketing", "plan.md").save(by, "plan").later(45).remove(by, "tmp").save(by, "plan");
    expect(daysOf(log).map(({ day, entries }) => [day, entries.map(lineOf)])).toEqual([
      ["2026-12-27", ["Otterflo, for you changed plan.md 2→3"]],
      ["2026-12-26", ["Otterflo, for you changed plan.md 1→2"]],
    ]);
  });

  it("is the routine's when a routine started it, as far as the reader may know", () => {
    const log = new FakeLog().had("bugs", "Marketing", "bugs.csv").save(runOf("r1", riley), "bugs");
    const answer = { ...joinPages(log.history()), runs: [run("r1", { routine: { id: "rt1", name: "Weekly bug digest" } })] };
    const [day] = changeEntries(answer, { tree: log.tree(), me, timeZone });
    expect(day!.entries[0]!.by).toMatchObject({ kind: "routine", text: "Weekly bug digest", routine: { id: "rt1" }, userId: riley.userId });
    expect(entriesOf(log)[0]!.by).toMatchObject({ kind: "agent", text: "Otterflo, for Riley", routine: null });
  });

  it("carries its run, whose chat only the reader's own has", () => {
    const log = new FakeLog().had("plan", "Marketing", "plan.md").save(runOf("r1"), "plan");
    expect(filesOf(log, { runs: [run("r1")] })[0]!.run).toMatchObject({ id: "r1", chatId: "chat-r1" });
    expect(filesOf(log)[0]!.run).toBeNull();
  });

  it("counts lines only where Home's answer has them for every text it changed", () => {
    const by = runOf("r1");
    const log = new FakeLog().had("plan", "Marketing", "plan.md").had("logo", "Marketing", "logo.png").save(by, "plan").save(by, "logo");
    const home: HomeAnswer = { ...log.home(), runs: [{ ...run("r1"), state: null, lines: [{ nodeId: "plan", added: 4, removed: 1 }, { nodeId: "logo", added: null, removed: null }] }] };
    const [day] = changeEntries(home, { tree: log.tree(), me, timeZone });
    expect(day!.entries.map((entry) => (entry as FilesEntry).lines)).toEqual([null, { added: 4, removed: 1 }]);
  });
});

describe("what an agent does outside a run", () => {
  it("goes by its pauses on both pages, as what Otterflo does by itself, and is one line from four things on", () => {
    const lines = (by: By, ids: string, apart: number) => {
      const log = new FakeLog();
      for (const id of ids) log.had(id, "Marketing", `${id}.md`).later(apart).save(by, id);
      const inHistory = linesOf(log);
      expect(joinedOf(log).map(lineOf)).toEqual(inHistory);
      return inHistory;
    };
    const connected: By = { ...sam, agent: { id: "claude-code", name: "Claude Code" } };
    expect(lines(connected, "abcd", 10)).toEqual(["Claude Code, for Sam changed 4 files"]);
    expect(lines(mover, "abcd", 10)).toEqual(["Otterflo changed 4 files"]);
    for (const by of [connected, mover]) {
      expect(lines(by, "abc", 10)).toHaveLength(3);
      expect(lines(by, "abcd", 60)).toHaveLength(4);
    }
  });
});

describe("what Otterflo does by itself", () => {
  it("is Otterflo's, for nobody, and joined like a person's", () => {
    const log = new FakeLog().had("plan", "Marketing", "plan.md").save(mover, "plan").later(10).save(mover, "plan").later(40).save(mover, "plan");
    expect(linesOf(log)).toEqual(["Otterflo changed plan.md 3→4", "Otterflo changed plan.md 1→3"]);
    expect(entriesOf(log)[0]!.by).toMatchObject({ kind: "agent", userId: null, agent: { id: "otterflo", name: "Otterflo" } });
  });
});

describe("a design and a skill", () => {
  const withDesign = () =>
    new FakeLog().hadFolder("Invite", "Marketing", "Invite screen").had("manifest", "Invite", "design.json").had("index", "Invite", "index.html").hadFolder("boards", "Invite", "artboards").had("phone", "boards", "Phone.html").had("mail", "boards", "Mail.html");

  it("are one thing, whichever of their files changed", () => {
    const by = runOf("r1");
    const log = withDesign().save(by, "phone").save(by, "mail").save(by, "index");
    const [entry, ...others] = filesOf(log);
    expect(others).toEqual([]);
    expect(entry).toMatchObject({ happened: "changed", title: "Invite screen", things: [{ nodeId: "Invite", kind: "design" }] });
    expect(entry!.undo.map(({ nodeId }) => nodeId)).toEqual(["mail", "phone"]);
  });

  it("aren't shown when Otterflo only drew their page and their picture again", () => {
    const log = withDesign().had("preview", "Invite", "preview.png").save(runOf("r1"), "index").save(riley, "preview");
    expect(linesOf(log)).toEqual([]);
    // A page of the same name that someone wrote is a file like any other.
    expect(linesOf(new FakeLog().had("site", "Marketing", "index.html").save(riley, "site"))).toEqual(["Riley Moore changed index.html 1→2"]);
  });

  it("were made when their folder or their own file was, and go in one piece", () => {
    const by = runOf("r1");
    const log = new FakeLog().makeFolder(by, "Invite", "Marketing", "Invite screen").make(by, "manifest", "Invite", "design.json").makeFolder(by, "boards", "Invite", "artboards").make(by, "phone", "boards", "Phone.html").make(by, "index", "Invite", "index.html");
    const [entry, ...others] = filesOf(log);
    expect(others).toEqual([]);
    expect(entry).toMatchObject({ happened: "made", title: "Invite screen" });
    expect(entry!.undo.map(({ nodeId, kind }) => `${kind} ${nodeId}`)).toEqual(["made phone", "made boards", "made manifest", "made Invite"]);
  });

  it("count a file that went or came in them as a change to them", () => {
    const log = withDesign().remove(riley, "phone").later(1).make(riley, "tablet", "boards", "Tablet.html");
    expect(filesOf(log).map(({ happened, title, undo }) => [happened, title, undo.map(({ kind, nodeId }) => `${kind} ${nodeId}`)])).toEqual([["changed", "Invite screen", ["made tablet", "deleted phone"]]]);
  });

  it("are a skill by its title", () => {
    const log = new FakeLog().hadFolder("Launch email", "Marketing").had("skill", "Launch email", "SKILL.md").had("sample", "Launch email", "sample.md").save(riley, "sample").save(riley, "skill");
    expect(filesOf(log)).toMatchObject([{ happened: "changed", title: "Launch email", things: [{ kind: "skill", nodeId: "Launch email" }] }]);
  });
});

describe("days", () => {
  it("go by the reader's calendar, and by when a change ended", () => {
    // 11:50 PM in Chicago, and 12:15 AM on the next day.
    const log = new FakeLog("2026-12-26T05:50:00.000Z").had("plan", "Marketing", "plan.md").had("notes", "Marketing", "notes.md").save(riley, "plan").save(sam, "notes").later(25).save(riley, "plan");
    expect(daysOf(log).map(({ day, entries }) => [day, entries.map(lineOf)])).toEqual([
      ["2026-12-26", ["Riley Moore changed plan.md 1→3"]],
      ["2026-12-25", ["Sam Taylor changed notes.md 1→2"]],
    ]);
    // In Berlin it is all the same morning.
    expect(daysOf(log, { zone: "Europe/Berlin" }).map(({ day, entries }) => [day, entries.length])).toEqual([["2026-12-26", 2]]);
    // And in Tokyo the afternoon.
    expect(daysOf(log, { zone: "Asia/Tokyo" }).map(({ day }) => day)).toEqual(["2026-12-26"]);
  });

  it("never hold a line of two days: a rename after midnight is the next day's", () => {
    const log = new FakeLog("2026-12-26T05:50:00.000Z").had("plan", "Marketing", "plan.md").save(riley, "plan").later(15).rename(riley, "plan", "The plan.md");
    expect(daysOf(log).map(({ day, entries }) => [day, entries.map(lineOf)])).toEqual([
      ["2026-12-26", ["Riley Moore renamed The plan.md"]],
      ["2026-12-25", ["Riley Moore changed The plan.md 1→2"]],
    ]);
  });

  it("have 23 and 25 hours when the clocks change", () => {
    const night = (from: string, hours: number) => {
      const log = new FakeLog(from).had("plan", "Marketing", "plan.md");
      for (let hour = 0; hour < hours; hour += 1) log.save(riley, "plan").later(60);
      return daysOf(log).map(({ day, entries }) => [day, entries.length]);
    };
    // Clocks go forward on March 8, 2026, and back on November 1. Each starts at 12:30 AM.
    expect(night("2026-03-08T06:30:00.000Z", 24)).toEqual([["2026-03-09", 1], ["2026-03-08", 23]]);
    expect(night("2026-11-01T05:30:00.000Z", 26)).toEqual([["2026-11-02", 1], ["2026-11-01", 25]]);
  });

  it("come newest first, with their lines, and know their newest time", () => {
    const log = new FakeLog("2026-12-24T15:00:00.000Z").had("a", "Marketing", "a.md").had("b", "Marketing", "b.md").save(riley, "a").later(60).save(sam, "b").at("2026-12-26T15:00:00.000Z").save(riley, "a");
    expect(daysOf(log).map(({ day, at, entries }) => [day, at, entries.map(({ title }) => title)])).toEqual([
      ["2026-12-26", "2026-12-26T15:00:00.000Z", ["a.md"]],
      ["2026-12-24", "2026-12-24T16:00:00.000Z", ["b.md", "a.md"]],
    ]);
  });

  it("are none for nothing", () => {
    expect(changeEntries(NOTHING, { tree: TREE, me, timeZone })).toEqual([]);
    expect(changeEntries({ since: null, changes: [], runs: [] }, { tree: TREE, me, timeZone })).toEqual([]);
  });
});

describe("a list that isn't split by day", () => {
  const lines = (log: FakeLog) => joinedOf(log).map(lineOf);
  const page = () => new FakeLog("2026-12-22T15:00:00.000Z").had("plan", "Marketing", "plan.md");
  const DAY = 24 * 60;

  it("has one line for all a person did to a thing, however many days it took", () => {
    const log = page();
    for (let index = 0; index < 80; index += 1) log.later(index % 10 === 0 ? DAY : 6).save(sam, "plan");
    expect(lines(log)).toEqual(["Sam Taylor changed plan.md 1→81"]);
    expect(joinedOf(log)[0]!.at).toBe(log.events.at(-1)!.at);
    expect(daysOf(log)).toHaveLength(8);
  });

  it("starts another line where someone else changed the thing in between", () => {
    const log = page().save(sam, "plan").later(120).save(riley, "plan").later(120).save(sam, "plan");
    expect(lines(log)).toEqual(["Sam Taylor changed plan.md 3→4", "Riley Moore changed plan.md 2→3", "Sam Taylor changed plan.md 1→2"]);
  });

  it("has two lines, not twenty, for two people who write in one file together", () => {
    const log = page();
    for (let index = 0; index < 20; index += 1) log.later(1).save(index % 2 ? sam : riley, "plan");
    expect(joinedOf(log).map(({ by }) => by.text)).toEqual(["Sam Taylor", "Riley Moore"]);
  });

  it("goes on in another file of the same design or skill", () => {
    const log = new FakeLog("2026-12-22T15:00:00.000Z").hadFolder("Invite", "Marketing", "Invite screen").had("manifest", "Invite", "design.json").hadFolder("boards", "Invite", "artboards").had("phone", "boards", "Phone.html").had("mail", "boards", "Mail.html");
    expect(lines(log.save(sam, "phone").later(3 * DAY).save(sam, "mail"))).toEqual(["Sam Taylor changed Invite screen 1→2 1→2"]);
  });

  it("keeps all a run did in one line, whatever the day and whoever saved in between", () => {
    const by = runOf("r1");
    const log = page().save(by, "plan").later(60).save(sam, "plan").later(2 * DAY).save(by, "plan");
    expect(lines(log)).toEqual(["Otterflo, for you changed plan.md 3→4 1→2", "Sam Taylor changed plan.md 2→3"]);
    for (const id of ["a", "b", "c"]) log.make(by, id, "Marketing", `${id}.md`).later(DAY);
    expect(lines(log)).toEqual(["Otterflo, for you changed 4 files", "Sam Taylor changed plan.md 2→3"]);
  });

  it("counts the lines of all the files in a run's line", () => {
    const by = runOf("r1");
    const log = new FakeLog();
    for (const id of ["a", "b", "c", "d"]) log.had(id, "Marketing", `${id}.md`).save(by, id).later(DAY);
    const lines = [{ nodeId: "a", added: 12, removed: 3 }, { nodeId: "b", added: 4, removed: 0 }, { nodeId: "c", added: null, removed: null }, { nodeId: "elsewhere", added: 9, removed: 9 }];
    const [list] = changeEntries({ ...log.home(), runs: [{ ...run("r1"), state: null, lines }] }, { tree: log.tree(), me, joined: true });
    expect(list!.entries).toMatchObject([{ title: "4 files", lines: { added: 16, removed: 3 }, run: { id: "r1", chatId: "chat-r1" } }]);
  });

  it("makes one line of three files added, moved or deleted in one go, and not of files that were edited", () => {
    const log = () => ["a", "b", "c"].reduce((all, id) => all.had(id, "Marketing", `${id}.md`), new FakeLog().hadFolder("Launch", "Marketing"));
    const each = (act: (all: FakeLog, id: string) => FakeLog) => lines(["a", "b", "c"].reduce((all, id) => act(all, id).later(1), log()));
    expect(each((all, id) => all.move(sam, id, "Launch"))).toEqual(["Sam Taylor moved 3 files in Launch"]);
    expect(each((all, id) => all.remove(sam, id))).toEqual(["Sam Taylor deleted 3 files"]);
    expect(each((all, id) => all.save(sam, id))).toHaveLength(3);
    const added = (apart: number) => lines(["x", "y", "z"].reduce((all, id) => all.make(sam, id, "Launch", `${id}.png`).later(apart), log()));
    expect(added(1)).toEqual(["Sam Taylor made 3 files in Launch"]);
    expect(added(60)).toHaveLength(3);
  });

  it("says of what is gone only that, whoever worked on it before", () => {
    const log = page().save(sam, "plan").later(60).save(runOf("r1"), "plan").later(60).remove(riley, "plan");
    expect(lines(log)).toEqual(["Riley Moore deleted plan.md"]);
    expect(joinedOf(log)[0]!.undo).toEqual([expect.objectContaining({ nodeId: "plan", kind: "deleted" })]);
    expect(lines(log.later(60).bringBack(sam, "plan").later(60).save(sam, "plan").later(60).remove(alex, "plan"))).toEqual(["You deleted plan.md"]);
  });

  it("says nothing of what came and went, whoever made it and whoever deleted it", () => {
    expect(lines(new FakeLog().make(sam, "draft", "Marketing", "draft.md").later(DAY).save(alex, "draft").later(DAY).remove(riley, "draft"))).toEqual([]);
  });

  it("says nothing of a deletion that someone took back", () => {
    const log = page().save(sam, "plan").later(60).remove(sam, "plan").later(60).bringBack(riley, "plan");
    expect(joinedOf(log).map(({ by, happened, at }) => [by.text, happened, at])).toEqual([
      ["Riley Moore", "back", "2026-12-22T17:00:00.000Z"],
      ["Sam Taylor", "changed", "2026-12-22T15:00:00.000Z"],
    ]);
    const own = page().remove(sam, "plan").later(DAY).bringBack(sam, "plan");
    expect(joinedOf(own)).toMatchObject([{ happened: "back", undo: [] }]);
  });

  it("has a line for a folder that got another name or place, or was deleted", () => {
    const log = new FakeLog().root("Sales").hadFolder("Launch", "Marketing").hadFolder("Old", "Marketing").rename(sam, "Launch", "Spring launch").later(DAY).move(sam, "Launch", "Sales").later(1).makeFolder(sam, "New", "Marketing").later(1).remove(riley, "Old");
    expect(lines(log)).toEqual(["Riley Moore deleted Old", "Sam Taylor moved Spring launch"]);
  });

  it("has one line for a repo's branch, and one for a routine until someone else changes it", () => {
    const answer = {
      ...NOTHING,
      repoChanges: [turn("t2", "2026-12-26T18:00:00.000Z"), turn("t1", "2026-12-24T18:00:00.000Z")],
      routineChanges: [routine("v2", "2026-12-26T15:00:00.000Z"), routine("v1", "2026-12-24T15:00:00.000Z")],
    };
    const entries = changeEntries(answer, { tree: TREE, me, joined: true }).flatMap((day) => day.entries);
    expect(entries.map((entry) => [entry.kind, entry.kind === "repo" ? entry.turns.length : entry.kind === "routine" && entry.changes.length])).toEqual([["repo", 2], ["routine", 2]]);
  });

  it("is empty when nothing happened", () => {
    expect(changeEntries({ since: null, changes: [], runs: [] }, { tree: TREE, me, joined: true })).toEqual([]);
  });

  it("holds what the days hold, whatever happens, and each thing as it is now", { timeout: 60_000 }, () => {
    for (let seed = 1; seed <= 400; seed += 1) {
      const log = randomLog(seed);
      const entries = joinedOf(log);
      expect(new Set(entries.map(({ key }) => key)).size, `seed ${seed}`).toBe(entries.length);
      expect(entries.map(({ at }) => at)).toEqual(entries.map(({ at }) => at).sort().reverse());

      const things = (each: readonly ChangeEntry[]) => each.flatMap((entry) => (entry.kind === "files" ? entry.things : []));
      const joined = things(entries);
      // As far as the reader is told: what was made where they can't look, or under a hidden name, was there before for them.
      const told = joinPages(log.history()).changes;
      const wasMade = (id: string) => told.some(({ nodeId, kind }) => nodeId === id && kind === "create");
      const inDays = things(entriesOf(log));
      // What became a part of a design or a skill is told as that. And a new folder that its maker gave another name later is still only a new folder, which has no line.
      const parts = new Set(inDays.flatMap(({ nodeId, undo }) => undo.map((change) => change.nodeId).filter((id) => id !== nodeId)));
      const ids = (each: readonly ChangedThing[]) => new Set(each.filter(({ nodeId, kind }) => !parts.has(nodeId) && !(kind === "folder" && wasMade(nodeId))).map(({ nodeId }) => nodeId));
      expect(ids(joined), `seed ${seed}`).toEqual(ids(inDays.filter(({ nodeId, gone, happened }) => !gone || (happened === "deleted" && !wasMade(nodeId)))));
      for (const { nodeId, gone, happened } of joined) {
        expect(happened === "deleted", `seed ${seed}: ${nodeId}`).toBe(gone);
        if (gone) expect(joined.filter((thing) => thing.nodeId === nodeId)).toHaveLength(1);
      }

      // Between two lines of one person about one file someone else changed it.
      const single = entries.filter((entry) => entry.things.length === 1 && entry.things[0]!.kind === "file" && entry.by.kind !== "agent");
      for (const [index, newer] of single.entries()) {
        const older = single.slice(index + 1).find((entry) => entry.things[0]!.nodeId === newer.things[0]!.nodeId && entry.by.userId === newer.by.userId);
        if (!older) continue;
        const between = log.events.filter(({ nodeId, at, by }) => nodeId === newer.things[0]!.nodeId && at >= older.at && at <= newer.startedAt && (by.userId !== newer.by.userId || by.agent));
        expect(between.length, `seed ${seed}: ${newer.title}`).toBeGreaterThan(0);
      }
    }
  });
});

const turn = (id: string, at: string, more: Partial<HistoryRepoChange> = {}): HistoryRepoChange => ({
  id,
  branchId: "b1",
  runId: `run-${id}`,
  turn: 1,
  mountId: "m1",
  repo: "acme/acme-app",
  name: "acme-app",
  path: "/Engineering/acme-app",
  teamId: "t-eng",
  nodeId: "n-app",
  branch: "otterflo/faster-list",
  title: "Load the customer list in pages",
  agent: { id: "otterflo", name: "Otterflo" },
  person: { userId: alex.userId, name: alex.name },
  routine: null,
  chatId: "chat-1",
  added: 64,
  removed: 21,
  files: 3,
  commits: 1,
  pushed: true,
  undo: null,
  pullRequest: null,
  at,
  ...more,
});

describe("work in a repo", () => {
  const read = (repoChanges: HistoryRepoChange[]) => changeEntries({ ...NOTHING, repoChanges }, { tree: TREE, me, timeZone });

  it("is one line for a branch and a day, with the numbers of its one turn", () => {
    const [day] = read([turn("t1", "2026-12-26T15:00:00.000Z")]);
    expect(day!.entries).toMatchObject([{ kind: "repo", title: "Load the customer list in pages", branchId: "b1", added: 64, removed: 21, files: 3, commits: 1, chatId: "chat-1", by: { text: "Otterflo, for you" }, undone: false }]);
    expect(entryWords(day!.entries[0]!)).toEqual({ title: "Load the customer list in pages", name: "acme-app", facts: ["acme-app"] });
  });

  it("opens to its turns when there are several, whose lines don't add up", () => {
    const days = read([
      turn("t3", "2026-12-26T18:00:00.000Z", { title: "Say when a page is loading", added: 5, removed: 1, files: 1 }),
      turn("t2", "2026-12-26T16:00:00.000Z"),
      turn("t1", "2026-12-25T16:00:00.000Z"),
      turn("x1", "2026-12-26T17:00:00.000Z", { branchId: "b2" }),
    ]);
    expect(days.map(({ day, entries }) => [day, entries.map((entry) => entry.kind === "repo" && [entry.branchId, entry.title, entry.added, entry.files, entry.turns.map(({ id }) => id)])])).toEqual([
      ["2026-12-26", [["b1", "Say when a page is loading", null, null, ["t3", "t2"]], ["b2", "Load the customer list in pages", 64, 3, ["x1"]]]],
      ["2026-12-25", [["b1", "Load the customer list in pages", 64, 3, ["t1"]]]],
    ]);
  });

  it("says when all of it was undone", () => {
    const undone = (...undo: HistoryRepoChange["undo"][]) => (read(undo.map((each, index) => turn(`t${index}`, "2026-12-26T15:00:00.000Z", { undo: each })))[0]!.entries[0] as { undone: boolean }).undone;
    expect(undone("done", "done")).toBe(true);
    expect(undone("done", null)).toBe(false);
    expect(undone("conflict")).toBe(false);
  });

  it("is a routine's by its name, and someone else's without their chat", () => {
    const [day] = read([turn("t1", "2026-12-26T15:00:00.000Z", { routine: { id: "rt", name: "Nightly fixes" } }), turn("t2", "2026-12-26T14:00:00.000Z", { branchId: "b2", branch: null, runId: null, chatId: null, person: { userId: riley.userId, name: riley.name } })]);
    expect(day!.entries.map(({ by }) => by.text)).toEqual(["Nightly fixes", "Otterflo, for Riley"]);
  });

  it("comes from Home as well, with the whole branch's numbers and no turns", () => {
    const { branchId, runId: _run, turn: _turn, routine: _routine, pushed: _pushed, undo: _undo, ...branch } = turn("t1", "2026-12-26T15:00:00.000Z");
    const [day] = changeEntries({ since: null, changes: [], runs: [], repoChanges: [{ ...branch, id: branchId }] }, { tree: TREE, me, timeZone });
    expect(day!.entries).toMatchObject([{ kind: "repo", key: "repo:b1:2026-12-26", branchId: "b1", added: 64, files: 3, turns: [], undone: false }]);
  });

  it("stands between files by its time", () => {
    const log = new FakeLog("2026-12-26T15:00:00.000Z").had("a", "Marketing", "a.md").save(riley, "a").later(60).had("b", "Marketing", "b.md").save(riley, "b");
    const [day] = changeEntries({ ...joinPages(log.history()), repoChanges: [turn("t1", "2026-12-26T15:30:00.000Z")] }, { tree: log.tree(), me, timeZone });
    expect(day!.entries.map(({ title }) => title)).toEqual(["b.md", "Load the customer list in pages", "a.md"]);
  });
});

const routine = (id: string, at: string, more: Partial<HistoryRoutineChange> = {}): HistoryRoutineChange => ({
  id,
  routine: { id: "rt1", name: "Weekly bug digest" },
  teamId: "t-eng",
  version: 2,
  kind: "changed",
  reason: null,
  fields: ["instruction"],
  by: { userId: riley.userId, name: riley.name },
  agent: null,
  runId: null,
  chatId: null,
  before: { instruction: "Start with the bug" },
  after: { instruction: "Start with the customer" },
  at,
  ...more,
});

describe("a routine", () => {
  const read = (routineChanges: HistoryRoutineChange[]) => changeEntries({ ...NOTHING, routineChanges }, { tree: TREE, me, timeZone }).flatMap(({ entries }) => entries);
  const factsOf = (more: Partial<HistoryRoutineChange>) => entryWords(read([routine("v1", "2026-12-26T15:00:00.000Z", more)])[0]!).facts;

  it("is told by its name and by what changed in it", () => {
    const [entry] = read([routine("v2", "2026-12-26T15:00:00.000Z")]);
    expect(entry).toMatchObject({ kind: "routine", title: "Weekly bug digest", by: { text: "Riley Moore" }, before: { instruction: "Start with the bug" } });
    expect(entryWords(entry!)).toEqual({ title: "Weekly bug digest", name: null, facts: ["Changed its instructions"] });
    expect(factsOf({ fields: ["triggers", "limits"] })).toEqual(["Changed when it runs and its limits"]);
    expect(factsOf({ fields: ["instruction", "triggers", "limits", "agent"] })).toEqual(["Changed its instructions and 3 more things"]);
    expect(factsOf({ fields: ["somethingNew"] })).toEqual(["Changed its settings"]);
    expect(factsOf({ kind: "created", fields: [] })).toEqual(["New routine"]);
    expect(factsOf({ kind: "resumed", fields: [] })).toEqual(["Turned on"]);
    expect(factsOf({ kind: "taken_over", fields: [] })).toEqual(["Taken over"]);
    expect(factsOf({ kind: "paused", fields: [], reason: "manual" })).toEqual(["Paused"]);
    expect(factsOf({ kind: "paused", fields: [], reason: "failures", by: null })).toEqual(["Paused after 3 failed runs in a row"]);
    expect(factsOf({ kind: "paused", fields: [], reason: "a_new_reason", by: null })).toEqual(["Paused"]);
  });

  it("is one line while someone keeps changing it, with the fields as they were before all of it", () => {
    const entries = read([
      routine("v5", "2026-12-26T17:00:00.000Z", { kind: "paused", fields: [], before: null, after: null }),
      routine("v4", "2026-12-26T16:40:00.000Z", { fields: ["triggers"], before: { triggers: ["Mon"] }, after: { triggers: ["Tue"] } }),
      routine("v3", "2026-12-26T16:30:00.000Z", { before: { instruction: "Two" }, after: { instruction: "Three" } }),
      routine("v2", "2026-12-26T16:10:00.000Z", { before: { instruction: "One" }, after: { instruction: "Two" } }),
      routine("v1", "2026-12-26T15:00:00.000Z"),
    ]);
    expect(entries.map((entry) => entry.kind === "routine" && [entryWords(entry).facts[0], entry.changes.map(({ id }) => id)])).toEqual([
      ["Paused", ["v5"]],
      ["Changed when it runs and its instructions", ["v4", "v3", "v2"]],
      ["Changed its instructions", ["v1"]],
    ]);
    expect(entries[1]).toMatchObject({ before: { instruction: "One", triggers: ["Mon"] }, after: { instruction: "Three", triggers: ["Tue"] } });
  });

  it("isn't one line when someone else changed it in between", () => {
    const by = { userId: sam.userId, name: sam.name };
    const entries = read([routine("v3", "2026-12-26T15:10:00.000Z"), routine("v2", "2026-12-26T15:05:00.000Z", { by }), routine("v1", "2026-12-26T15:00:00.000Z")]);
    expect(entries.map(({ by: { text } }) => text)).toEqual(["Riley Moore", "Sam Taylor", "Riley Moore"]);
  });

  it("is changed by an agent for someone, or by Otterflo itself", () => {
    const entries = read([routine("v2", "2026-12-26T15:10:00.000Z", { by: { userId: alex.userId, name: alex.name }, agent: { id: "otterflo", name: "Otterflo" } }), routine("v1", "2026-12-26T15:00:00.000Z", { kind: "paused", by: null, reason: "failures" })]);
    expect(entries.map(({ by: { text } }) => text)).toEqual(["Otterflo, for you", "Otterflo"]);
  });
});

describe("the words of a line", () => {
  const wordsOf = (log: FakeLog, read?: Parameters<typeof entryWords>[1]) => entryWords(entriesOf(log)[0]!, read);
  const page = (name = "launch-plan.md") => new FakeLog().had("plan", "Marketing", name);

  it("are the file's name until it is read, then its own title over its name", () => {
    const log = page().save(riley, "plan");
    expect(wordsOf(log)).toEqual({ title: "launch-plan.md", name: null, facts: ["Changed"] });
    expect(wordsOf(log, { title: "How we launch", changed: "1 change · Pricing" })).toEqual({ title: "How we launch", name: "launch-plan.md", facts: ["launch-plan.md"] });
  });

  it("say what changed when the title is the file's name already", () => {
    const log = page("Launch plan.md").save(riley, "plan");
    expect(wordsOf(log, { title: "Launch plan", changed: "1 change · Pricing" })).toEqual({ title: "Launch plan", name: null, facts: ["1 change · Pricing"] });
    expect(wordsOf(page("bugs.csv").save(riley, "plan"), { title: null, changed: "2 rows added" })).toEqual({ title: "bugs.csv", name: null, facts: ["2 rows added"] });
  });

  it("say what else happened, always", () => {
    const read = { title: "How we launch", changed: "New page" };
    expect(wordsOf(page().rename(riley, "plan", "plan.md"), read).facts).toEqual(["plan.md", "Renamed"]);
    expect(wordsOf(page().hadFolder("Launch", "Marketing").move(riley, "plan", "Launch"), read).facts).toEqual(["launch-plan.md", "Moved to Launch"]);
    expect(wordsOf(page().hadFolder("Launch", "Marketing").move(riley, "plan", "Launch").save(riley, "plan"), read).facts).toEqual(["launch-plan.md", "Moved to Launch"]);
    expect(wordsOf(page().save(sam, "plan").goBack(riley, "plan"), read).facts).toEqual(["launch-plan.md", "Went back to an earlier version"]);
    expect(wordsOf(page().remove(sam, "plan").bringBack(riley, "plan"), read).facts).toEqual(["launch-plan.md", "Back again"]);
    expect(wordsOf(page().remove(riley, "plan"))).toEqual({ title: "launch-plan.md", name: null, facts: ["Deleted"] });
    expect(wordsOf(new FakeLog().make(riley, "plan", "Marketing", "plan.md"))).toEqual({ title: "plan.md", name: null, facts: ["Added"] });
    expect(wordsOf(new FakeLog().make(riley, "plan", "Marketing", "plan.md"), read).facts).toEqual(["plan.md", "New page"]);
  });

  it("call a task by its title, and by its key under it", () => {
    const log = new FakeLog().hadFolder("tasks", "Marketing").had("t", "tasks", "MKT-12 Draft the launch emails.md").save(riley, "t");
    expect(wordsOf(log)).toEqual({ title: "Draft the launch emails", name: "MKT-12", facts: ["MKT-12"] });
  });

  it("call what marks something by what it marks", () => {
    const log = new FakeLog().hadFolder("Spring", "Marketing", "Spring launch").had("project", "Spring", "project.md").had("memory", "Marketing", "MEMORY.md").save(riley, "memory").later(1).save(riley, "project");
    expect(entriesOf(log).map((entry) => entryWords(entry))).toEqual([
      { title: "Spring launch", name: "project.md", facts: ["project.md"] },
      { title: "Marketing memory", name: "MEMORY.md", facts: ["MEMORY.md"] },
    ]);
  });

  it("are few for several things", () => {
    const by = runOf("r1");
    const log = new FakeLog();
    for (const id of ["a", "b", "c", "d"]) log.make(by, id, "Marketing", `${id}.md`);
    expect(wordsOf(log)).toEqual({ title: "4 files", name: null, facts: ["Added"] });
    log.had("e", "Marketing", "e.md").save(by, "e");
    expect(wordsOf(log)).toEqual({ title: "5 files", name: null, facts: ["Changed"] });
  });
});

describe("a file's own title", () => {
  const thing = (name: string, path = `/Marketing/${name}`) => ({ kind: "file" as const, name, path });

  it("is a page's first heading", () => {
    expect(ownTitle(thing("launch-plan.md"), "Intro\n\n# How **we** launch\n\ntext")).toBe("How we launch");
    expect(ownTitle(thing("launch-plan.md"), "No heading here")).toBeNull();
    expect(ownTitle(thing("launch-plan.md"), null)).toBeNull();
  });

  it("is a skill's and a project's own, from their first lines", () => {
    expect(ownTitle({ kind: "skill", name: "launch-email", path: "/Marketing/launch-email" }, "---\ntitle: Launch email\n---\n# Steps")).toBe("Launch email");
    expect(ownTitle(thing("project.md", "/Marketing/Spring/project.md"), "---\nname: Spring launch\n---\n# Goals")).toBe("Spring launch");
  });

  it("is a MEMORY.md's first heading where no place keeps its memory", () => {
    const text = "# What we learned\n";
    const log = new FakeLog().hadFolder("Notes", "Marketing").had("own", "Notes", "MEMORY.md").had("memory", "Marketing", "MEMORY.md").save(riley, "memory").later(1).save(riley, "own");
    const words = filesOf(log).map((entry) => [entryWords(entry).title, entryWords(entry, { title: ownTitle(entry.things[0]!, text) }).title]);
    expect(words).toEqual([["MEMORY.md", "What we learned"], ["Marketing memory", "Marketing memory"]]);
    // Also for who leaves out what kind of thing it is.
    expect(ownTitle(thing("MEMORY.md"), text)).toBe("Marketing memory");
  });

  it("is never read out of code, a sheet or a task", () => {
    expect(ownTitle(thing("deploy.sh"), "# Deploys the app\n")).toBeNull();
    expect(ownTitle(thing("bugs.csv"), "# id,Title\n")).toBeNull();
    expect(ownTitle(thing("MKT-1 Do it.md", "/Marketing/tasks/MKT-1 Do it.md"), "# Notes\n")).toBeNull();
  });
});

describe("where the reader looked last", () => {
  const days = () => {
    const log = new FakeLog("2026-12-25T15:00:00.000Z").had("a", "Marketing", "a.md").save(riley, "a").later(120).save(riley, "a").at("2026-12-26T15:00:00.000Z").save(riley, "a");
    return daysOf(log);
  };
  const keys = days().flatMap(({ entries }) => entries.map(({ key }) => key));

  it("is between the lines from after and from before", () => {
    expect(visitLine(days(), "2026-12-25T16:00:00.000Z")).toBe(keys[2]);
    expect(visitLine(days(), "2026-12-25T18:00:00.000Z")).toBe(keys[1]);
  });

  it("is nowhere on a first visit, with nothing newer, or nothing older", () => {
    expect(visitLine(days(), null)).toBeNull();
    expect(visitLine(days(), "2026-12-26T15:00:00.000Z")).toBeNull();
    expect(visitLine(days(), "2026-12-24T15:00:00.000Z")).toBeNull();
    expect(visitLine([], "2026-12-24T15:00:00.000Z")).toBeNull();
  });
});

describe("pages of History", () => {
  const busy = () => {
    const log = new FakeLog("2026-12-26T14:00:00.000Z").had("a", "Marketing", "a.md").had("b", "Marketing", "b.md").had("c", "Marketing", "c.md");
    for (let index = 0; index < 40; index += 1) log.save([riley, sam, alex][index % 3]!, ["a", "b", "c"][(index * 7) % 3]!).later(index % 5 === 0 ? 45 : 4);
    return log;
  };

  it("come to the same lines, however they are cut and in whatever order they were read", () => {
    const log = busy();
    const options = { tree: log.tree(), me, timeZone };
    const whole = changeEntries(joinPages(log.history()), options);
    for (const limit of [1, 3, 7]) {
      const pages = log.history({ limit });
      expect(changeEntries(joinPages(pages), options)).toEqual(whole);
      expect(changeEntries(joinPages([...pages].reverse()), options)).toEqual(whole);
      // Page 1 read once more.
      expect(changeEntries(joinPages([pages[0]!, ...pages]), options)).toEqual(whole);
    }
  });

  it("hold a change once that went on since they were read", () => {
    const log = new FakeLog().had("a", "Marketing", "a.md").had("b", "Marketing", "b.md").save(sam, "b").save(riley, "a");
    const older = log.history();
    log.later(5).save(riley, "a").later(5).save(riley, "a");
    const [day] = changeEntries(joinPages([...log.history({ limit: 1 }).slice(0, 1), ...older]), { tree: log.tree(), me, timeZone });
    expect(day!.entries.map(lineOf)).toEqual(["Riley Moore changed a.md 1→4", "Sam Taylor changed b.md 1→2"]);
  });

  it("end where the last one did", () => {
    const pages = busy().history({ limit: 5 });
    expect(joinPages(pages.slice(0, 2)).nextCursor).toBe("after 10");
    expect(joinPages(pages).nextCursor).toBeNull();
    expect(joinPages([])).toEqual(NOTHING);
  });
});

describe("whatever happens", () => {
  it("Home and History come to the same lines, in any time zone", { timeout: 60_000 }, () => {
    for (let seed = 1; seed <= 400; seed += 1) {
      const log = randomLog(seed);
      const zone = ["America/Chicago", "Asia/Kolkata", "Pacific/Auckland", "UTC"][seed % 4]!;
      const days = daysOf(log, { zone });
      const entries = days.flatMap(({ entries: each }) => each);

      // Each line has its own key, and stands on the day it says.
      expect(new Set(entries.map(({ key }) => key)).size, `seed ${seed}`).toBe(entries.length);
      const dayOf = new Intl.DateTimeFormat("en-CA", { timeZone: zone, year: "numeric", month: "2-digit", day: "2-digit" });
      for (const { day, entries: each } of days) for (const entry of each) expect(dayOf.format(new Date(entry.at)), `seed ${seed}`).toBe(day);
      expect(days.map(({ day }) => day)).toEqual([...days.map(({ day }) => day)].sort().reverse());

      // What several people saved is never one change: each stretch is by one person, or one run.
      for (const entry of entries) {
        if (entry.kind !== "files") continue;
        for (const { nodeId, kind, from, to } of entry.things.flatMap(({ changes }) => changes)) {
          if (kind !== "changed") continue;
          const lines = log.events.filter((event) => event.nodeId === nodeId);
          const saves = lines.filter((event, index) => event.version! > from! && event.version! <= to! && (event.kind === "update" || (event.kind === "restore" && lines[index - 1]!.kind !== "delete")));
          expect(saves).toHaveLength(to! - from!);
          expect(new Set(saves.map(({ by }) => JSON.stringify(by))).size, `seed ${seed}: ${nodeId} ${from}→${to}`).toBe(1);
        }
      }
    }
  });
});
