import { describe, expect, it } from "vitest";
import { changeEntries, type ChangeEntry, type FilesEntry } from "../change-entries";
import { joinPages, type HistoryRepoChange, type HistoryRoutineChange } from "../history-answer";
import { heightOf, isSameThing, seenOf, titleAt, toSeeOf, type ToSee } from "../what-to-see";
import { alex, FakeLog, riley, runOf } from "./fake-log";

/** What there is to look at in each line of a log, the newest first. */
function toSee(log: FakeLog): Array<ToSee | null> {
  const tree = log.tree();
  const entries = changeEntries(joinPages(log.history()), { tree, me: alex.userId, joined: true }).flatMap((day) => day.entries);
  return entries.map((entry) => toSeeOf(entry, tree));
}

const seenIn = (log: FakeLog) => {
  const [first] = toSee(log);
  if (first?.kind !== "thing") throw new Error("not a thing");
  return first.seen;
};

describe("what there is to look at in a line", () => {
  it("is a file with its changes, and none of its text that hasn't to be read", () => {
    const seen = seenIn(new FakeLog().had("plan", "Marketing", "plan.md").save(riley, "plan"));
    expect(seen).toMatchObject({ kind: "file", name: "plan.md", path: "/Marketing/plan.md", nodeId: "plan", happened: "changed", changes: [{ kind: "changed", from: 1, to: 2 }] });
    // Its title is in what changed, and only a design needs the time.
    expect(Object.keys(seen)).not.toEqual(expect.arrayContaining(["now"]));
    expect(Object.keys(seen)).not.toEqual(expect.arrayContaining(["at"]));
  });

  it("has the page as it is now for its title when only its name changed", () => {
    expect(seenIn(new FakeLog().had("plan", "Marketing", "plan.md", 4).rename(riley, "plan", "launch.md")).now).toEqual({ nodeId: "plan", version: 4 });
    expect(seenIn(new FakeLog().had("plan", "Marketing", "plan.md", 4).goBack(riley, "plan")).now).toBeUndefined();
    expect(seenIn(new FakeLog().hadFolder("Photos", "Marketing").rename(riley, "Photos", "Pictures")).now).toBeUndefined();
  });

  it("has a skill's own page for its title when another of its files changed", () => {
    const skill = () => new FakeLog().hadFolder("skills", "Marketing").hadFolder("launch", "skills", "launch-email").had("page", "launch", "SKILL.md", 3).had("helper", "launch", "run.py", 2);
    expect(seenIn(skill().save(riley, "helper"))).toMatchObject({ kind: "skill", name: "launch-email", now: { nodeId: "page", version: 3 } });
    expect(seenIn(skill().save(riley, "helper").save(riley, "page")).now).toBeUndefined();
  });

  it("knows when the work on a design began and ended", () => {
    const log = new FakeLog("2026-12-26T15:00:00.000Z").hadFolder("design", "Marketing", "Launch page").had("manifest", "design", "design.json").hadFolder("artboards", "design").had("home", "artboards", "home.html");
    expect(seenIn(log.save(riley, "home").later(5).save(riley, "home"))).toMatchObject({ kind: "design", nodeId: "design", startedAt: "2026-12-26T15:00:00.000Z", at: "2026-12-26T15:05:00.000Z" });
  });

  it("is read again when a new picture was drawn of a model, and not for the one of a design of artboards", () => {
    const model = (version: number) => new FakeLog().hadFolder("design", "Marketing", "Bracket").had("manifest", "design", "design.json").had("shot", "design", "preview.png", version).had("model", "design", "model.js").save(riley, "model");
    expect(seenIn(model(4)).pictureNow).toBe(4);
    expect(seenIn(new FakeLog().hadFolder("design", "Marketing", "Bracket").had("manifest", "design", "design.json").save(riley, "manifest")).pictureNow).toBeNull();
    expect(toSee(model(4))).not.toEqual(toSee(model(5)));
    const boards = new FakeLog().hadFolder("design", "Marketing", "Launch page").had("manifest", "design", "design.json").had("shot", "design", "preview.png", 4).hadFolder("artboards", "design").had("home", "artboards", "home.html").save(riley, "home");
    expect(seenIn(boards).pictureNow).toBeUndefined();
  });

  it("is a list of names when there are several, with a task by its title", () => {
    const log = new FakeLog().hadFolder("tasks", "Marketing");
    log.make(runOf("r1"), "a", "Marketing", "a.md").make(runOf("r1"), "b", "Marketing", "b.csv").make(runOf("r1"), "c", "Marketing", "c.png").make(runOf("r1"), "t", "tasks", "MKT-7 Write the email.md");
    expect(toSee(log)).toEqual([{ kind: "names", names: ["Write the email", "c.png", "b.csv", "a.md"], more: 0 }]);
    // Hundreds of names aren't needed to show four.
    for (let index = 0; index < 300; index += 1) log.make(runOf("r1"), `more${index}`, "Marketing", `more ${index}.md`);
    expect(toSee(log)).toEqual([{ kind: "names", names: ["more 299.md", "more 298.md", "more 297.md", "more 296.md"], more: 300 }]);
  });

  it("is nothing for what is gone", () => {
    expect(toSee(new FakeLog().had("plan", "Marketing", "plan.md").remove(riley, "plan"))).toEqual([null]);
  });

  it("is what an agent did in a repo, turn by turn, and nothing where that isn't told", () => {
    const turn = (more: Partial<HistoryRepoChange>) => ({ runId: "r1", turn: 2, mountId: "m1", ...more }) as HistoryRepoChange;
    const repo = (turns: HistoryRepoChange[]) => toSeeOf({ kind: "repo", turns } as ChangeEntry, new FakeLog().tree());
    expect(repo([turn({}), turn({ turn: 1 }), turn({ runId: null }), turn({ turn: null })])).toEqual({ kind: "repo", turns: [{ runId: "r1", turn: 2, mountId: "m1" }, { runId: "r1", turn: 1, mountId: "m1" }] });
    expect(repo([])).toBeNull();
  });

  it("is a routine as it was and as it is", () => {
    const routine = { kind: "routine", before: { instruction: "Ask." }, after: { instruction: "Write." }, changes: [] as HistoryRoutineChange[] } as unknown as ChangeEntry;
    expect(toSeeOf(routine, new FakeLog().tree())).toEqual({ kind: "routine", before: { instruction: "Ask." }, after: { instruction: "Write." } });
  });

  it("is plain data, so that the same line is the same question", () => {
    const log = new FakeLog().had("plan", "Marketing", "plan.md").save(riley, "plan").later(1).rename(riley, "plan", "launch.md");
    const seen = toSee(log);
    expect(JSON.parse(JSON.stringify(seen))).toEqual(seen);
    expect(toSee(log)).toEqual(seen);
  });
});

describe("where a thing's own title is read", () => {
  /** For each line of a log, the newest first. */
  const titlesOf = (log: FakeLog) => {
    const tree = log.tree();
    const entries = changeEntries(joinPages(log.history()), { tree, me: alex.userId, joined: true }).flatMap((day) => day.entries) as FilesEntry[];
    return entries.map(({ things: [thing] }) => titleAt(seenOf(thing!, tree)));
  };
  const page = () => new FakeLog().had("plan", "Marketing", "plan.md", 4);

  it("is the newest version the line made of it, whoever saved after that", () => {
    expect(titlesOf(page().save(riley, "plan").later(5).save(riley, "plan").later(5).save(alex, "plan"))).toEqual([{ nodeId: "plan", version: 7 }, { nodeId: "plan", version: 6 }]);
  });

  it("is the page as it is now when nothing in it changed", () => {
    expect(titlesOf(page().rename(riley, "plan", "launch.md"))).toEqual([{ nodeId: "plan", version: 4 }]);
    // A page by itself, as one that somebody wrote a comment on.
    expect(titleAt(seenOf({ kind: "file", nodeId: "plan", name: "plan.md", title: "plan.md", path: "/Marketing/plan.md", rootId: "Marketing", mediaType: null, gone: false }, page().tree()))).toEqual({ nodeId: "plan", version: 4 });
  });

  it("is a skill's own page, whichever of its files changed", () => {
    const skill = new FakeLog().hadFolder("launch", "Marketing", "launch-email").had("page", "launch", "SKILL.md", 3).had("helper", "launch", "run.md", 2);
    expect(titlesOf(skill.save(riley, "helper"))).toEqual([{ nodeId: "page", version: 3 }]);
    expect(titlesOf(skill.save(riley, "page").save(riley, "helper"))).toEqual([{ nodeId: "page", version: 4 }]);
  });

  it("is nowhere for what is known by its name, and for what is gone", () => {
    const log = new FakeLog().hadFolder("tasks", "Marketing").had("task", "tasks", "MKT-7 Write the email.md").had("sheet", "Marketing", "bugs.csv").hadFolder("design", "Marketing", "Invite screen").had("manifest", "design", "design.json");
    expect(titlesOf(log.save(riley, "task").save(riley, "sheet").save(riley, "manifest"))).toEqual([null, null, null]);
    expect(titlesOf(page().save(riley, "plan").remove(riley, "plan"))).toEqual([null]);
  });
});

describe("while it is read", () => {
  const thing = (path: string, from: number | null, more: { happened?: "deleted" | "changed"; kind?: "file" | "design" } = {}): ToSee => ({
    kind: "thing",
    seen: { changes: [{ nodeId: path, path, kind: from === null ? "made" : "changed", from, to: (from ?? 0) + 1 }], ...more },
  });

  it("keeps the room of a picture that is always there", () => {
    expect(heightOf(thing("/Marketing/hero.png", 1))).toBe(124);
    expect(heightOf(thing("/Marketing/hero.png", null))).toBe(164);
    expect(heightOf(thing("/Marketing/Launch page/artboards/home.html", 1, { kind: "design" }))).toBe(124);
    expect(heightOf(thing("/Marketing/Launch page/artboards/home.html", null, { kind: "design" }))).toBe(164);
  });

  it("keeps none where there may be nothing to see, or a line or two", () => {
    expect(heightOf(thing("/Marketing/plan.md", 1))).toBeNull();
    expect(heightOf(thing("/Marketing/hero.png", 1, { happened: "deleted" }))).toBeNull();
    // A model's picture is there or it isn't.
    expect(heightOf(thing("/Marketing/Bracket/design.json", 1, { kind: "design" }))).toBeNull();
    expect(heightOf({ kind: "names", names: ["a.png"], more: 0 })).toBeNull();
    expect(heightOf({ kind: "repo", turns: [] })).toBeNull();
  });

  it("goes on showing the same thing's picture from before, and never another's", () => {
    const [home, later, other] = [thing("/Marketing/plan.md", 1), thing("/Marketing/plan.md", 2), thing("/Marketing/launch.md", 1)];
    expect(isSameThing(home, later)).toBe(true);
    expect(isSameThing(home, other)).toBe(false);
    expect(isSameThing({ kind: "names", names: ["a.md"], more: 0 }, { kind: "names", names: ["a.md"], more: 0 })).toBe(false);
    expect(isSameThing({ kind: "thing", seen: { changes: [] } }, { kind: "thing", seen: { changes: [] } })).toBe(false);
  });
});

it("says only what the reading goes by", () => {
  const log = new FakeLog().had("plan", "Marketing", "plan.md").save(riley, "plan");
  const tree = log.tree();
  const [entry] = changeEntries(joinPages(log.history()), { tree, me: alex.userId })[0]!.entries as FilesEntry[];
  // What is undone, who may see it and where it stands say nothing about the picture.
  expect(Object.keys(seenOf(entry!.things[0]!, tree)).sort()).toEqual(["changes", "happened", "kind", "name", "nodeId", "path"]);
});
