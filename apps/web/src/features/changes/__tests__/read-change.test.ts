import type { DiffFileSummary } from "@otterflo/diff";
import { describe, expect, it } from "vitest";
import type { RunChanges } from "@/features/github/changes/types";
import type { Pictured } from "../picture-of";
import { readChange, readToSee, type ChangeReader } from "../read-change";
import type { Seen } from "../what-to-see";

/** A version of a file: its text, or what else is known of it. */
type Saved = string | { text?: string; size?: number; at?: string };

const MINUTE = 60_000;
const START = Date.parse("2026-12-26T15:00:00.000Z");
const minute = (minutes: number) => new Date(START + minutes * MINUTE).toISOString();

/** Files as the app reads them, with a list of what was read. */
function files(given: Record<string, Saved[]>, { drawn, broken, runs = {} }: { drawn?: string; broken?: string; runs?: Record<string, Pick<RunChanges, "turns">> } = {}) {
  const read: string[] = [];
  const savedAt = (nodeId: string, version: number) => {
    const saved = given[nodeId]?.[version - 1];
    return saved === undefined ? null : typeof saved === "string" ? { text: saved } : saved;
  };
  const reader: ChangeReader = {
    async size(nodeId, version) {
      const saved = savedAt(nodeId, version);
      return saved && (saved.size ?? saved.text?.length ?? 0);
    },
    async text(nodeId, version) {
      if (broken === nodeId) throw new Error("away");
      read.push(`${nodeId} ${version}`);
      return savedAt(nodeId, version)?.text ?? null;
    },
    async blob(nodeId, version) {
      read.push(`${nodeId} ${version}`);
      return savedAt(nodeId, version) && new Blob([`${nodeId} ${version}`]);
    },
    async drawnPicture() {
      return drawn ? { nodeId: drawn, versions: given[drawn]!.map((saved, index) => ({ version: index + 1, createdAt: (saved as { at: string }).at })) } : null;
    },
    async dress({ nodeId }, html) {
      read.push(`dress ${nodeId}`);
      return { css: ":host { --brand: #1f6f5c }", images: new Map(html.includes("logo.png") ? [["logo.png", new Blob(["logo"])]] : []) };
    },
    async runChanges(runId) {
      read.push(`run ${runId}`);
      return runs[runId] ?? null;
    },
    names: async () => new Map([["user:u_riley", "Riley Moore"]]),
  };
  return { reader, read };
}

const changed = (nodeId: string, path: string, from: number, to: number): Pictured => ({ nodeId, path, kind: "changed", from, to });
const made = (nodeId: string, path: string, to = 1): Pictured => ({ nodeId, path, kind: "made", from: null, to });
const seen = (changes: Pictured[], more: Partial<Seen> = {}): Seen => {
  const path = more.path ?? changes[0]?.path ?? "/Marketing/launch.md";
  return { kind: "file", path, name: path.slice(path.lastIndexOf("/") + 1), changes, ...more };
};
const PAGE = "/Marketing/launch.md";
const blobText = (blob: Blob | null | undefined) => (blob ? blob.text() : null);

describe("reading a page", () => {
  const BEFORE = "# Launch plan\n\nThe store opens on Friday.\n\nAsk Riley.\n";
  const AFTER = "# Launch plan\n\nThe store opens on Monday.\n\nAsk Riley.\n";

  it("gives what changed, its title and that in words, and reads each version once", async () => {
    const { reader, read } = files({ page: [BEFORE, AFTER] });
    expect(await readChange(seen([changed("page", PAGE, 1, 2)]), reader)).toEqual({
      picture: { kind: "words", parts: [{ text: "The store opens on " }, { text: "Friday", mark: "removed" }, { text: "Monday", mark: "added" }, { text: "." }] },
      drawn: null,
      title: "Launch plan",
      changed: expect.any(String),
    });
    expect(read.sort()).toEqual(["page 1", "page 2"]);
  });

  it("reads only the page itself when it is new", async () => {
    const { reader, read } = files({ page: [BEFORE] });
    const result = await readChange(seen([made("page", PAGE)]), reader);
    expect(result).toMatchObject({ picture: { kind: "lines" }, title: "Launch plan", changed: "New page" });
    expect(read).toEqual(["page 1"]);
  });

  it("doesn't read what is over a megabyte, and shows nothing half", async () => {
    const big = { text: BEFORE, size: 1024 * 1024 + 1 };
    const one = files({ page: [BEFORE, big] });
    expect(await readChange(seen([changed("page", PAGE, 1, 2)]), one.reader)).toEqual({ picture: null, drawn: null, title: null, changed: null });
    expect(one.read).toEqual([]);
    const two = files({ page: [big, AFTER] });
    expect(await readChange(seen([changed("page", PAGE, 1, 2)]), two.reader)).toEqual({ picture: null, drawn: null, title: "Launch plan", changed: null });
    expect(two.read).toEqual(["page 2"]);
    // A megabyte itself is fine.
    const three = files({ page: [{ text: BEFORE, size: 1024 * 1024 }, AFTER] });
    expect((await readChange(seen([changed("page", PAGE, 1, 2)]), three.reader)).picture).not.toBeNull();
  });

  it("shows nothing when a version can't be read, and says so when it is the network", async () => {
    const { reader } = files({ page: [BEFORE] });
    expect(await readChange(seen([changed("page", PAGE, 1, 2)]), reader)).toEqual({ picture: null, drawn: null, title: null, changed: null });
    await expect(readChange(seen([changed("page", PAGE, 1, 2)]), files({ page: [BEFORE, AFTER] }, { broken: "page" }).reader)).rejects.toThrow("away");
  });

  it("shows the newest of several pieces, passes over what nobody can see, and counts the rest", async () => {
    const versions = [
      "# Launch\n\nOne.\n\nTwo.\n\nThree.\n",
      "# Launch\n\nOne!\n\nTwo!\n\nThree.\n",
      "# Launch\n\nOne!\n\nTwo!\n\nThree, by Riley.\n",
      "# Launch\n\nOne!\n\nTwo, really!\n\nThree, by Riley.\n",
      "# Launch\n\nOne!\n\nTwo, really!\n\nThree, by Riley and Sam.\n",
      "# Launch\n\n\n\nOne!\n\nTwo, really!\n\nThree, by Riley and Sam.\n\n\n",
    ];
    const { reader } = files({ page: versions });
    const { picture, changed: words } = await readChange(seen([changed("page", PAGE, 5, 6), changed("page", PAGE, 3, 4), changed("page", PAGE, 1, 2)]), reader);
    expect(picture).toMatchObject({ kind: "words", parts: [{ text: "Two" }, { text: ", really", mark: "added" }, { text: "!" }] });
    // Two lines from the first piece.
    expect(picture!.more).toBe(2);
    // Nobody counted all three, so it only says that it changed.
    expect(words).toBeNull();
  });

  it("reads three pieces at most, and says that there are more", async () => {
    const versions = Array.from({ length: 12 }, (_, index) => `# Launch\n\nLine ${index}.\n`);
    const { reader, read } = files({ page: versions });
    const pieces = [11, 9, 7, 5, 3, 1].map((from) => changed("page", PAGE, from, from + 1));
    const { picture } = await readChange(seen(pieces), reader);
    expect(new Set(read)).toEqual(new Set(["page 12", "page 11", "page 10", "page 9", "page 8", "page 7"]));
    expect(picture!.more).toBe(5);
  });

  it("shows a new page before what was changed in it afterwards", async () => {
    const { reader } = files({ page: ["# Launch\n\nOne.\n\nTwo.\n", "# Launch\n\nOne.\n\nTwo. Riley.\n", "# Launch!\n\nOne.\n\nTwo. Riley.\n"] });
    const result = await readChange(seen([changed("page", PAGE, 2, 3), made("page", PAGE)]), reader);
    expect(result).toMatchObject({ picture: { kind: "lines", lines: [{ text: "One." }, { text: "Two." }], more: 1 }, title: "Launch!" });
  });

  it("reads the page as it is now for its title when only its name changed", async () => {
    const moved: Pictured = { nodeId: "page", path: PAGE, kind: "moved", from: null, to: null, before: { parentId: "Marketing", name: "plan.md", path: "/Marketing/plan.md" }, after: { parentId: "Marketing", name: "launch.md" } };
    const { reader, read } = files({ page: [BEFORE, AFTER] });
    const result = await readChange(seen([moved], { now: { nodeId: "page", version: 2 } }), reader);
    expect(result).toEqual({ picture: { kind: "words", parts: [{ text: "plan.md", mark: "removed" }, { text: "launch.md", mark: "added" }] }, drawn: null, title: "Launch plan", changed: null });
    expect(read).toEqual(["page 2"]);
  });

  it("shows what changed in a page that got a new name as well, not the name", async () => {
    const moved: Pictured = { nodeId: "page", path: PAGE, kind: "moved", from: null, to: null, before: { parentId: "Marketing", name: "plan.md", path: "/Marketing/plan.md" } };
    const { reader } = files({ page: [BEFORE, AFTER] });
    const { picture } = await readChange(seen([moved, changed("page", PAGE, 1, 2)]), reader);
    expect(JSON.stringify(picture)).toContain("Monday");
    expect(picture!.more).toBeUndefined();
  });
});

describe("reading a change by itself", () => {
  it("gives the same as a line about its file", async () => {
    const given = { page: ["# Launch plan\n\nFriday.\n", "# Launch plan\n\nMonday.\n"] };
    const change = changed("page", PAGE, 1, 2);
    expect(await readChange({ changes: [change] }, files(given).reader)).toEqual(await readChange(seen([change]), files(given).reader));
    const words = files({ page: ["# Launch\n\nFriday.\n", "# Launch\n\nMonday.\n"] });
    // The page is called what its file is called, so what changed is worth reading for.
    expect((await readChange({ changes: [change] }, words.reader, { only: "words" })).changed).not.toBeNull();
  });
});

describe("reading only for the words", () => {
  it("reads one version of a page that has a title of its own", async () => {
    const { reader, read } = files({ page: ["# Launch plan\n\nFriday.\n", "# Launch plan\n\nMonday.\n"] });
    expect(await readChange(seen([changed("page", PAGE, 1, 2)]), reader, { only: "words" })).toEqual({ picture: null, drawn: null, title: "Launch plan", changed: null });
    expect(read).toEqual(["page 2"]);
  });

  it("reads both where the title is the file's name, and never a picture", async () => {
    const sheet = files({ sheet: ["Name,City\nAlex,Austin\n", "Name,City\nAlex,Austin\nSam,Boston\nDana,Denver\n"] });
    expect(await readChange(seen([changed("sheet", "/Marketing/people.csv", 1, 2)]), sheet.reader, { only: "words" })).toEqual({ picture: null, drawn: null, title: null, changed: "2 rows added" });
    const page = files({ page: ["# Launch\n\nFriday.\n", "# Launch\n\nMonday.\n"] });
    expect((await readChange(seen([changed("page", PAGE, 1, 2)]), page.reader, { only: "words" })).changed).not.toBeNull();
    const image = files({ image: [{ size: 10 }, { size: 10 }] });
    expect(await readChange(seen([changed("image", "/Marketing/hero.png", 1, 2)]), image.reader, { only: "words" })).toEqual({ picture: null, drawn: null, title: null, changed: "New version" });
    expect(image.read).toEqual([]);
  });
});

describe("reading other files", () => {
  it("names the people in a task", async () => {
    const task = (assignee: string) => `---\nkey: MKT-1\nstatus: todo\nassignee: ${assignee}\n---\nWrite it.\n`;
    const { reader } = files({ task: [task("user:u_sam"), task("user:u_riley")] });
    const { picture, title } = await readChange(seen([changed("task", "/Marketing/tasks/MKT-1 Write it.md", 1, 2)]), reader);
    expect(JSON.stringify(picture)).toContain("Riley Moore");
    expect(title).toBeNull();
  });

  it("gives an image before and after, up to five megabytes", async () => {
    const { reader } = files({ image: [{ size: 5 * 1024 * 1024 }, { size: 10 }] });
    const change = changed("image", "/Marketing/hero.png", 1, 2);
    const { picture, drawn, changed: words } = await readChange(seen([change]), reader);
    expect(picture).toBeNull();
    expect(words).toBe("New version");
    expect(drawn?.isNew).toBe(false);
    expect(drawn?.kind === "images" && [await blobText(drawn.before), await blobText(drawn.after)]).toEqual(["image 1", "image 2"]);
    const big = files({ image: [{ size: 5 * 1024 * 1024 + 1 }, { size: 10 }] });
    // Only one of the two would look as if it had just been made.
    expect((await readChange(seen([change]), big.reader)).drawn).toBeNull();
    const fresh = files({ image: [{ size: 10 }] });
    expect(await readChange(seen([made("image", "/Marketing/hero.png")]), fresh.reader)).toMatchObject({ drawn: { kind: "images", isNew: true, before: null }, changed: "New picture" });
  });

  it("opens nothing of a PDF or a spreadsheet, and says that there is a new version", async () => {
    const { reader, read } = files({ file: [{ size: 10 }, { size: 10 }] });
    expect(await readChange(seen([changed("file", "/Marketing/deck.pdf", 1, 2)]), reader)).toEqual({ picture: null, drawn: null, title: null, changed: "New version" });
    expect(await readChange(seen([changed("file", "/Marketing/plan.xlsx", 1, 2)]), reader)).toMatchObject({ picture: null, changed: "New version" });
    expect(read).toEqual([]);
  });

  it("reads nothing for a file that is gone", async () => {
    const { reader, read } = files({});
    expect(await readChange(seen([]), reader)).toEqual({ picture: null, drawn: null, title: null, changed: null });
    expect(read).toEqual([]);
  });

  it("shows a skill's own page first", async () => {
    const path = "/Marketing/skills/launch-email";
    const skill = (step: string) => `---\ntitle: Launch email\n---\n# Steps\n\n${step}\n`;
    const { reader } = files({ page: [skill("Ask."), skill("Write.")], helper: ["a = 1\n", "a = 2\n"] });
    const result = await readChange(seen([changed("helper", `${path}/run.py`, 1, 2), changed("page", `${path}/SKILL.md`, 1, 2)], { kind: "skill", path, name: "launch-email" }), reader);
    expect(result.title).toBe("Launch email");
    expect(JSON.stringify(result.picture)).toContain("Write");
    expect(result.picture!.more).toBe(2);
  });
});

describe("reading a design", () => {
  const board = (name: string, ...layers: string[]) =>
    [`<div data-artboard data-oid="root0001" data-name="${name}" style="width: 400px; height: 300px">`, ...layers.map((text, index) => `  <p data-oid="layer${index}">${text}</p>`), "</div>", ""].join("\n");
  const design = "/Marketing/Launch page";
  const at = (name: string) => `${design}/artboards/${name}.html`;
  const of = (changes: Pictured[], more: Partial<Seen> = {}) => seen(changes, { kind: "design", nodeId: "design", path: design, name: "Launch page", ...more });

  it("shows the artboard with the most changed layers, and counts the others", async () => {
    const { reader } = files({
      home: [board("Home", "One", "Two", "Three"), board("Home", "One", "Two", "Three!")],
      story: [board("Story", "One", "Two", "Three"), board("Story", "One!", "Two!", "Three")],
      same: [board("Same", "One"), `${board("Same", "One")}\n`],
    });
    const { drawn, picture, title, changed: words } = await readChange(of([changed("same", at("same"), 1, 2), changed("home", at("home"), 1, 2), changed("story", at("story"), 1, 2)]), reader);
    expect(picture).toBeNull();
    expect(title).toBeNull();
    expect(drawn).toMatchObject({ kind: "boards", isNew: false, before: { name: "Story", width: 400, height: 300 }, after: { name: "Story" }, oids: ["layer0", "layer1"], more: 1 });
    expect(drawn?.kind === "boards" && drawn.after?.html).toContain("One!");
    expect(words).toBe("Changes on 3 artboards");
  });

  it("shows a new artboard whole, and a change to one that was there before a new one", async () => {
    const { reader } = files({ fresh: [board("Story", "One", "Two", "Three")], home: [board("Home", "One"), board("Home", "Two")] });
    const one = await readChange(of([made("fresh", at("fresh"))]), reader);
    expect(one.drawn).toMatchObject({ kind: "boards", isNew: true, before: null, after: { name: "Story" }, oids: [], more: 0 });
    const two = await readChange(of([made("fresh", at("fresh")), changed("home", at("home"), 1, 2)]), reader);
    expect(two.drawn).toMatchObject({ after: { name: "Home" }, more: 1 });
  });

  it("says nothing about the artboards of a design that is new itself", async () => {
    const { reader } = files({ fresh: [board("Story", "One")], home: [board("Home", "One")] });
    const { changed: words } = await readChange(of([made("fresh", at("fresh")), made("home", at("home"))], { happened: "made" }), reader);
    expect(words).toBeNull();
  });

  it("takes along what the shown artboard is drawn with, for both sides, and nothing for the others", async () => {
    const { reader, read } = files({ home: [board("Home", '<img src="../assets/logo.png">'), board("Home", "Two")], story: [board("Story", "One", "Two", "Three"), board("Story", "One!", "Two!", "Three!")] });
    const only = await readChange(of([changed("home", at("home"), 1, 2)]), reader);
    // The logo was only there before.
    expect(only.drawn?.kind === "boards" && [only.drawn.css, [...only.drawn.images.keys()]]).toEqual([":host { --brand: #1f6f5c }", ["logo.png"]]);
    await readChange(of([changed("home", at("home"), 1, 2), changed("story", at("story"), 1, 2)]), reader);
    expect(read.filter((each) => each.startsWith("dress"))).toEqual(["dress home", "dress story"]);
    expect((await readChange(of([changed("home", at("home"), 1, 2)]), reader, { only: "words" })).drawn).toBeNull();
    expect(read.filter((each) => each.startsWith("dress"))).toHaveLength(2);
  });

  it("reads six artboards at most", async () => {
    const names = Array.from({ length: 9 }, (_, index) => `b${index}`);
    const { reader, read } = files(Object.fromEntries(names.map((name) => [name, [board(name, "One"), board(name, "Two")]])));
    const { drawn } = await readChange(of(names.map((name) => changed(name, at(name), 1, 2))), reader);
    expect(new Set(read.filter((each) => !each.startsWith("dress")).map((each) => each.split(" ")[0]))).toEqual(new Set(names.slice(0, 6)));
    expect(drawn?.more).toBe(8);
  });

  it("shows an artboard's own change where only that is asked for", async () => {
    const { reader } = files({ home: [board("Home", "One"), board("Home", "Two")] });
    expect((await readChange({ changes: [changed("home", at("home"), 1, 2)] }, reader)).drawn).toMatchObject({ kind: "boards", oids: ["layer0"] });
  });

  it("passes over an artboard that can't be read", async () => {
    const { reader } = files({ home: [board("Home", "One"), board("Home", "Two")], odd: ["not an artboard", "still not one"] });
    const { drawn } = await readChange(of([changed("odd", at("odd"), 1, 2), changed("home", at("home"), 1, 2)]), reader);
    expect(drawn).toMatchObject({ after: { name: "Home" }, more: 1 });
  });

  it("shows a picture that was put into it when no artboard changed, and never its code", async () => {
    const { reader } = files({ logo: [{ size: 10 }], manifest: ["{}", '{"order":[]}'] });
    const result = await readChange(of([changed("manifest", `${design}/design.json`, 1, 2), made("logo", `${design}/assets/logo.png`)]), reader);
    expect(result).toMatchObject({ picture: null, drawn: { kind: "images", before: null }, changed: null });
    expect(await readChange(of([changed("manifest", `${design}/design.json`, 1, 2)]), reader)).toEqual({ picture: null, drawn: null, title: null, changed: null });
  });
});

describe("reading a model or a circuit board", () => {
  const part = "/Hardware/Bracket";
  const of = (changes: Pictured[], more: Partial<Seen> = {}) => seen(changes, { kind: "design", nodeId: "design", path: part, name: "Bracket", startedAt: minute(10), at: minute(20), ...more });
  const model = changed("model", `${part}/model.js`, 1, 2);
  const shots = async (at: number[], more: Partial<Seen> = {}, changes = [model]) => {
    const { reader, read } = files({ shot: at.map((minutes) => ({ size: 10, at: minute(minutes) })), model: ["a", "b"] }, { drawn: "shot" });
    const { drawn, picture } = await readChange(of(changes, more), reader);
    expect(picture).toBeNull();
    expect(read.filter((each) => each.startsWith("model"))).toEqual([]);
    return drawn?.kind === "images" ? [await blobText(drawn.before), await blobText(drawn.after)] : null;
  };

  it("shows the pictures that were drawn before it and after it", async () => {
    expect(await shots([1, 5, 21, 40])).toEqual(["shot 2", "shot 3"]);
    // The agent's own build drew it while it worked.
    expect(await shots([5, 12, 19])).toEqual(["shot 1", "shot 3"]);
    // Nothing was drawn before.
    expect(await shots([21])).toEqual([null, "shot 1"]);
  });

  it("shows nothing when no picture was drawn of it, or much later", async () => {
    expect(await shots([1, 5])).toBeNull();
    expect(await shots([5, 31])).toBeNull();
    expect(await shots([5, 30])).toEqual(["shot 1", "shot 2"]);
  });

  it("shows only what is new when it was made", async () => {
    expect(await shots([21], { happened: "made" }, [made("model", `${part}/model.js`)])).toEqual([null, "shot 1"]);
  });
});

describe("reading a line of a list", () => {
  it("lists the names it was given and reads nothing", async () => {
    const { reader, read } = files({});
    expect(await readToSee({ kind: "names", names: ["a.md", "b.md", "c.md", "d.md"], more: 2 }, reader)).toEqual({ picture: { kind: "files", names: ["a.md", "b.md", "c.md", "d.md"], more: 2 }, drawn: null, title: null, changed: null });
    expect((await readToSee({ kind: "names", names: ["a.md", "b.md"], more: 0 }, reader)).picture).toEqual({ kind: "files", names: ["a.md", "b.md"] });
    expect(read).toEqual([]);
  });

  it("shows what a routine is told to do now", async () => {
    const { reader } = files({});
    const { picture } = await readToSee({ kind: "routine", before: { instruction: "Write the digest on Friday." }, after: { instruction: "Write the digest on Monday." } }, reader);
    expect(picture).toMatchObject({ kind: "words", parts: [{}, { text: "Friday", mark: "removed" }, { text: "Monday", mark: "added" }, {}] });
  });

  it("reads a thing as a change by itself is read", async () => {
    const given = { page: ["# Launch\n\nFriday.\n", "# Launch\n\nMonday.\n"] };
    const what = seen([changed("page", PAGE, 1, 2)]);
    expect(await readToSee({ kind: "thing", seen: what }, files(given).reader)).toEqual(await readChange(what, files(given).reader));
  });

  describe("of a repo", () => {
    const file = (path: string, additions: number, more: Partial<DiffFileSummary> = {}): DiffFileSummary => ({ path, oldPath: null, status: "modified", additions, deletions: 1, binary: false, generated: false, ...more });
    const turn = (number: number, repos: Record<string, DiffFileSummary[]>, more = 0): RunChanges["turns"][number] =>
      ({ turn: number, at: minute(number), repos: Object.entries(repos).map(([mountId, changedFiles]) => ({ mountId, files: changedFiles, moreFiles: { count: more, additions: 0, deletions: 0 } })) }) as unknown as RunChanges["turns"][number];
    const turnOf = (runId: string, number: number, mountId = "m1") => ({ runId, turn: number, mountId });

    it("lists the files of that turn and that repo, with their lines", async () => {
      const { reader } = files({}, { runs: { r1: { turns: [turn(1, { m1: [file("src/old.ts", 1)] }), turn(2, { m1: [file("src/order.ts", 12), file("src/pay.ts", 3)], m2: [file("README.md", 9)] }, 7)] } } });
      const { picture, drawn } = await readToSee({ kind: "repo", turns: [turnOf("r1", 2)] }, reader);
      expect(drawn).toBeNull();
      expect(picture).toEqual({ kind: "files", names: [{ name: "order.ts", added: 12, removed: 1 }, { name: "pay.ts", added: 3, removed: 1 }], more: 7 });
    });

    it("lists what a tool wrote by itself last", async () => {
      const { reader } = files({}, { runs: { r1: { turns: [turn(1, { m1: [file("pnpm-lock.yaml", 900, { generated: true }), file("a.ts", 1), file("b.ts", 1), file("c.ts", 1), file("d.ts", 1)] })] } } });
      const { picture } = await readToSee({ kind: "repo", turns: [turnOf("r1", 1)] }, reader);
      expect(picture).toMatchObject({ names: [{ name: "a.ts" }, { name: "b.ts" }, { name: "c.ts" }, { name: "d.ts" }], more: 1 });
    });

    it("counts a file that two turns changed once, without lines nobody added up", async () => {
      const { reader, read } = files({}, { runs: { r1: { turns: [turn(1, { m1: [file("a.ts", 5), file("b.ts", 2)] }), turn(2, { m1: [file("a.ts", 1)] })] } } });
      const { picture } = await readToSee({ kind: "repo", turns: [turnOf("r1", 2), turnOf("r1", 1)] }, reader);
      expect(picture).toEqual({ kind: "files", names: [{ name: "a.ts", added: null, removed: null }, { name: "b.ts", added: 2, removed: 1 }] });
      expect(read).toEqual(["run r1"]);
    });

    it("shows nothing of what this person can't read, and asks for four runs at most", async () => {
      const { reader, read } = files({});
      expect((await readToSee({ kind: "repo", turns: [turnOf("r1", 1)] }, reader)).picture).toBeNull();
      await readToSee({ kind: "repo", turns: ["r2", "r3", "r4", "r5", "r6"].map((runId) => turnOf(runId, 1)) }, reader);
      expect(read).toEqual(["run r1", "run r2", "run r3", "run r4", "run r5"]);
    });
  });

  it("reads none of it when only words are asked for", async () => {
    const { reader, read } = files({});
    for (const what of [{ kind: "names" as const, names: ["a.md"], more: 0 }, { kind: "repo" as const, turns: [{ runId: "r1", turn: 1, mountId: "m1" }] }, { kind: "routine" as const, before: { name: "a" }, after: { name: "b" } }]) {
      expect(await readToSee(what, reader, { only: "words" })).toEqual({ picture: null, drawn: null, title: null, changed: null });
    }
    expect(read).toEqual([]);
  });
});
