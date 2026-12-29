import { describe, expect, it } from "vitest";
import { alex, FakeLog, riley, runOf, sam } from "@/features/changes/__tests__/fake-log";
import { changeEntries } from "@/features/changes/change-entries";
import { entryWords } from "@/features/changes/entry-words";
import { joinPages } from "@/features/changes/history-answer";
import { emptyTree, loadTree, type TreeNode } from "@/lib/tree/tree-state";
import type { HomeChange, HomeComment } from "../api";
import { changedRows, rowAtWork, rowLeads, rowTags, rowWho, rowWords, thingOfRow, type ChangedRow } from "../changed";
import type { HomeRunWithLines, RepoChange } from "../home-query";

const ALEX = { userId: "u-alex", name: "Alex Morgan" };
const SAM = { userId: "u-sam", name: "Sam Taylor" };
const RILEY = { userId: "u-riley", name: "Riley Moore" };
const OTTERFLO = { id: "otterflo", name: "Otterflo" };
const CLAUDE = { id: "claude-code", name: "Claude Code" };

const node = (id: string, parentId: string | null, name: string, kind: "file" | "folder" = "file"): TreeNode => ({
  id,
  parentId,
  rootId: "r-mkt",
  kind,
  name,
  path: "",
  ...(kind === "file" ? { version: 2, size: 100, mediaType: name.endsWith(".png") ? "image/png" : "text/markdown" } : {}),
  updatedAt: "2026-12-01T09:00:00.000Z",
  updatedBy: { ...ALEX, agent: null },
});

// /Marketing/{plan.md, .notes.md, index.html}, /Marketing/Spring launch/{brief.md, p1.png … p5.png}, and a design, Social posts.
const tree = loadTree(emptyTree, {
  full: true,
  cursor: "40",
  removed: [],
  nodes: [
    node("r-mkt", null, "Marketing", "folder"),
    node("n-plan", "r-mkt", "plan.md"),
    node("n-hidden", "r-mkt", ".notes.md"),
    node("n-site", "r-mkt", "index.html"),
    node("f-launch", "r-mkt", "Spring launch", "folder"),
    node("n-brief", "f-launch", "brief.md"),
    ...[1, 2, 3, 4, 5].map((number) => node(`n-p${number}`, "f-launch", `p${number}.png`)),
    node("d-social", "r-mkt", "Social posts", "folder"),
    node("n-manifest", "d-social", "design.json"),
    node("n-index", "d-social", "index.html"),
    node("n-preview", "d-social", "preview.png"),
    node("d-artboards", "d-social", "artboards", "folder"),
    node("n-post", "d-artboards", "post-1.html"),
  ],
});

const at = (hour: number, minute = 0) => `2026-12-06T${String(hour).padStart(2, "0")}:${String(minute).padStart(2, "0")}:00.000Z`;
const person = (who: { userId: string; name: string }) => ({ ...who, agent: null, runId: null, device: null });
const agent = (whose: { userId: string; name: string }, runId: string | null, which = OTTERFLO) => ({ ...whose, agent: which, runId, device: null });

let seq = 100;
function change(nodeId: string, when: string, by: HomeChange["by"], patch: Partial<HomeChange> = {}): HomeChange {
  seq += 1;
  const { name, kind, parentId } = tree.nodes.get(nodeId) ?? { name: `${nodeId}.md`, kind: "file" as const, parentId: "r-mkt" };
  return { seq, nodeId, rootId: "r-mkt", fromRootId: null, parentId, kind: "update", nodeKind: kind, name, path: `/Marketing/${name}`, version: 2, size: 10, mediaType: null, by, at: when, ...patch };
}
const run = (id: string, patch: Partial<HomeRunWithLines> = {}): HomeRunWithLines => ({
  id,
  status: "finished",
  state: "open",
  agent: OTTERFLO,
  person: ALEX,
  chatId: null,
  taskId: null,
  finishedAt: at(9),
  lines: [],
  ...patch,
});
const comment = (nodeId: string, when: string, body: string, patch: Partial<HomeComment> = {}): HomeComment => ({
  id: `c-${body}`,
  threadId: "t-1",
  nodeId,
  rootId: "r-mkt",
  name: "plan.md",
  path: "/Marketing/plan.md",
  nodeKind: "file",
  mediaType: "text/markdown",
  body,
  author: RILEY,
  agent: null,
  at: when,
  ...patch,
});
const repo = (id: string, when: string, patch: Partial<RepoChange> = {}): RepoChange => ({
  id,
  repo: "acme/console",
  name: "console",
  path: "/Marketing/console",
  nodeId: "f-console",
  mountId: "m-1",
  teamId: "t-mkt",
  branch: "otterflo/fix-invites",
  title: "Fix the invite email",
  agent: OTTERFLO,
  person: ALEX,
  chatId: "chat-1",
  added: 42,
  removed: 9,
  files: 3,
  commits: 2,
  pullRequest: null,
  at: when,
  ...patch,
});
const pullRequest = (state: "open" | "merged" = "open"): RepoChange["pullRequest"] => ({ number: 214, url: "https://github.example/acme/console/pull/214", state, draft: false, title: "Fix the invite email", checks: null }) as RepoChange["pullRequest"];

const rowsOf = (home: Partial<Parameters<typeof changedRows>[0]>) => changedRows({ since: null, changes: [], runs: [], comments: [], repoChanges: [], ...home }, tree, ALEX.userId);
const filesOf = (rows: ChangedRow[]) => rows.map((row) => (row.kind === "files" ? row.things.map((thing) => thing.nodeId) : row.kind));
const said = (rows: ChangedRow[]) => rows.map((row) => `${rowWords(row).title} | ${rowWho(row)} | ${rowTags(row).map((tag) => tag.text).join(" ")}`);

describe("people's changes", () => {
  it("makes one row of one file edited 80 times by one person, with its newest time", () => {
    const rows = rowsOf({ changes: Array.from({ length: 80 }, (_, index) => change("n-plan", at(3 + Math.floor(index / 10), (index % 10) * 6), person(SAM))) });
    expect(said(rows)).toEqual(["plan.md | Sam Taylor | Changed"]);
    expect(rows[0]!.at).toBe(at(10, 54));
  });

  it("starts a new row where someone else changed the file in between", () => {
    const rows = rowsOf({ changes: [change("n-plan", at(8), person(SAM)), change("n-plan", at(10), person(RILEY)), change("n-plan", at(12), person(SAM))] });
    expect(rows.map((row) => [row.by.name, row.at])).toEqual([["Sam Taylor", at(12)], ["Riley Moore", at(10)], ["Sam Taylor", at(8)]]);
    expect(new Set(rows.map((row) => row.key)).size).toBe(3);
  });

  it("makes two rows, not twenty, of two people who write in one file together", () => {
    const rows = rowsOf({ changes: Array.from({ length: 20 }, (_, index) => change("n-plan", at(9, index), person(index % 2 ? SAM : RILEY))) });
    expect(rows.map((row) => row.by.name)).toEqual(["Sam Taylor", "Riley Moore"]);
  });

  it("says added, renamed, moved, restored or deleted when that is what happened", () => {
    const rows = rowsOf({
      changes: [
        change("n-plan", at(9, 50), person(SAM), { kind: "create" }),
        change("n-plan", at(9, 51), person(SAM)),
        change("n-brief", at(9, 40), person(SAM), { kind: "rename" }),
        change("n-p1", at(9, 30), person(SAM), { kind: "rename" }),
        change("n-p1", at(9, 31), person(SAM), { kind: "move" }),
        change("n-p2", at(9, 10), person(SAM), { kind: "delete" }),
        change("n-p2", at(9, 20), person(SAM), { kind: "restore" }),
        change("n-gone", at(9), person(SAM), { kind: "delete", name: "old.md", path: "/Marketing/old.md" }),
        // An older version, put back as a new one.
        change("n-p3", at(8), person(RILEY), { version: 2 }),
        change("n-p3", at(8, 10), person(SAM), { kind: "restore", version: 3 }),
      ],
    });
    expect(said(rows)).toEqual([
      "plan.md | Sam Taylor | Added",
      "brief.md | Sam Taylor | Renamed",
      "p1.png | Sam Taylor | Moved",
      "p2.png | Sam Taylor | Restored",
      "old.md | Sam Taylor | Deleted",
      "p3.png | Sam Taylor | Restored",
      "p3.png | Riley Moore | Changed",
    ]);
  });

  it("makes one row of three files one person added to a folder in one go, and says which folder", () => {
    const added = (id: string, minute: number, who = SAM) => change(id, at(9, minute), person(who), { kind: "create" });
    expect(said(rowsOf({ changes: [added("n-p1", 1), added("n-p2", 2), added("n-p3", 3)] }))).toEqual(["3 files in Spring launch | Sam Taylor | Added"]);
    expect(filesOf(rowsOf({ changes: [added("n-p1", 1), added("n-p2", 2), added("n-p3", 3)] }))).toEqual([["n-p3", "n-p2", "n-p1"]]);
    expect(rowsOf({ changes: [added("n-p1", 1), added("n-p2", 2)] })).toHaveLength(2);
    expect(rowsOf({ changes: [added("n-p1", 1), added("n-p2", 2), added("n-p3", 3, RILEY)] })).toHaveLength(3);
    expect(rowsOf({ changes: [added("n-p1", 1), added("n-p2", 2), change("n-p3", at(14), person(SAM), { kind: "create" })] })).toHaveLength(3);
  });

  it("never puts together files a person edited: each is a piece of work of its own", () => {
    expect(rowsOf({ changes: ["n-p1", "n-p2", "n-p3", "n-p4"].map((id, index) => change(id, at(9, index), person(SAM))) })).toHaveLength(4);
  });
});

describe("an agent's changes", () => {
  it("makes a row of each thing a run changed, and one of four or more", () => {
    const changes = (ids: string[]) => ids.map((id, index) => change(id, at(9, index), agent(ALEX, "run-1")));
    expect(filesOf(rowsOf({ changes: changes(["n-plan", "n-brief", "n-p1"]), runs: [run("run-1")] }))).toEqual([["n-p1"], ["n-brief"], ["n-plan"]]);
    expect(said(rowsOf({ changes: changes(["n-brief", "n-p1", "n-p2", "n-p3"]), runs: [run("run-1")] }))).toEqual(["4 files in Spring launch | Otterflo, for you | Changed"]);
    // From all over a team folder: how many is enough, since the folder stands at the right of the row.
    expect(said(rowsOf({ changes: changes(["n-plan", "n-p1", "n-p2", "n-p3"]), runs: [run("run-1")] }))).toEqual(["4 files | Otterflo, for you | Changed"]);
  });

  it("keeps a run's work on one thing in one row, also when somebody saved in between", () => {
    const rows = rowsOf({ changes: [change("n-plan", at(8), agent(ALEX, "run-1")), change("n-plan", at(9), person(SAM)), change("n-plan", at(11), agent(ALEX, "run-1"))], runs: [run("run-1")] });
    expect(said(rows)).toEqual(["plan.md | Otterflo, for you | Changed", "plan.md | Sam Taylor | Changed"]);
  });

  it("keeps two runs apart, and tells one agent's from another's", () => {
    const rows = rowsOf({ changes: [change("n-plan", at(8), agent(ALEX, "run-1")), change("n-plan", at(9), agent(SAM, "run-2", CLAUDE))], runs: [run("run-1"), run("run-2", { agent: CLAUDE, person: SAM })] });
    expect(said(rows)).toEqual(["plan.md | Claude Code, for Sam | Changed", "plan.md | Otterflo, for you | Changed"]);
  });

  it("goes by the pauses when the change names no run", () => {
    const ids = ["n-plan", "n-brief", "n-p1", "n-p2"];
    expect(rowsOf({ changes: ids.map((id, index) => change(id, at(9, index * 10), agent(SAM, null))) })).toHaveLength(1);
    expect(rowsOf({ changes: ids.map((id, index) => change(id, at(9 + index), agent(SAM, null))) })).toHaveLength(4);
  });

  it("counts the lines of the files in the row, and none where none were counted", () => {
    const lines = [
      { nodeId: "n-plan", added: 12, removed: 3 },
      { nodeId: "n-brief", added: 4, removed: 0 },
      { nodeId: "n-p1", added: null, removed: null },
    ];
    const rows = rowsOf({ changes: ["n-plan", "n-brief", "n-p1"].map((id, index) => change(id, at(9, index), agent(ALEX, "run-1"))), runs: [run("run-1", { lines })] });
    expect(said(rows)).toEqual(["p1.png | Otterflo, for you | Changed", "brief.md | Otterflo, for you | +4", "plan.md | Otterflo, for you | +12 \u22123"]);
    const together = rowsOf({ changes: ["n-plan", "n-brief", "n-p1", "n-p2"].map((id, index) => change(id, at(9, index), agent(ALEX, "run-1"))), runs: [run("run-1", { lines })] });
    expect(said(together)).toEqual(["4 files | Otterflo, for you | +16 \u22123"]);
  });

  it("gives what Otterflo's own services changed to Otterflo, for nobody in particular", () => {
    const [row] = rowsOf({ changes: [change("n-plan", at(9), person({ userId: "otterflo-tasks", name: "otterflo-tasks" }))] });
    expect(row!.by).toMatchObject({ userId: null, agent: OTTERFLO });
    expect(rowWho(row!)).toBe("Otterflo");
  });
});

describe("what a change is about", () => {
  it("is the design, for a file inside one: making an artboard changes the design", () => {
    const rows = rowsOf({ changes: [change("n-post", at(9), person(SAM), { kind: "create" }), change("n-manifest", at(9, 1), person(SAM))] });
    expect(filesOf(rows)).toEqual([["d-social"]]);
    expect(said(rows)).toEqual(["Social posts | Sam Taylor | Changed"]);
    // One that was deleted since changed it too.
    const deleted = change("n-post-2", at(9), person(SAM), { kind: "delete", parentId: "d-artboards", name: "post-2.html", path: "/Marketing/Social posts/artboards/post-2.html" });
    expect(said(rowsOf({ changes: [deleted] }))).toEqual(["Social posts | Sam Taylor | Changed"]);
  });

  it("is nothing when Otterflo only kept a design's page and picture current", () => {
    expect(rowsOf({ changes: [change("n-index", at(9), person(SAM)), change("n-preview", at(9, 1), person(SAM))] })).toEqual([]);
    // An index.html of the team's own is a file like any other.
    expect(filesOf(rowsOf({ changes: [change("n-site", at(9), person(SAM))] }))).toEqual([["n-site"]]);
  });

  it("shows no hidden file, no new folder, and nothing that left the person's view", () => {
    expect(rowsOf({ changes: [change("n-hidden", at(9), person(SAM)), change("f-launch", at(9), person(SAM), { kind: "create" }), change("n-elsewhere", at(9), person(SAM))] })).toEqual([]);
  });

  it("is a folder that got another name or place, or was deleted", () => {
    const old = { nodeKind: "folder", name: "Old drafts", path: "/Marketing/Old drafts" } as const;
    const rows = rowsOf({ changes: [change("f-launch", at(10), person(SAM), { kind: "rename" }), change("f-old", at(9), person(RILEY), { ...old, kind: "delete" })] });
    expect(said(rows)).toEqual(["Spring launch | Sam Taylor | Renamed", "Old drafts | Riley Moore | Deleted"]);
    expect(rows.map((row) => rowLeads(row, tree))).toEqual([{ item: { kind: "node", node: { id: "f-launch", name: "Spring launch", kind: "folder" } } }, null]);
  });

  it("says only that it was deleted, by whoever did that, and leads nowhere", () => {
    const old = { name: "old.md", path: "/Marketing/old.md" };
    const rows = rowsOf({ changes: [change("n-gone", at(8), person(SAM), old), change("n-gone", at(9), agent(ALEX, "run-1"), old), change("n-gone", at(10), person(RILEY), { ...old, kind: "delete" })], runs: [run("run-1")] });
    expect(said(rows)).toEqual(["old.md | Riley Moore | Deleted"]);
    expect(rowLeads(rows[0]!, tree)).toBeNull();
  });

  it("is nothing for a file that came and went since", () => {
    const draft = { name: "draft.md", path: "/Marketing/draft.md" };
    expect(rowsOf({ changes: [change("n-draft", at(8), person(SAM), { ...draft, kind: "create" }), change("n-draft", at(9), person(SAM), { ...draft, kind: "delete" })] })).toEqual([]);
  });
});

describe("comments", () => {
  it("makes one row for each thing commented on, with the newest comment's words", () => {
    const rows = rowsOf({ comments: [comment("n-plan", at(10), "Second"), comment("n-plan", at(9), "First"), comment("n-post", at(8), "The green one", { agent: CLAUDE, author: SAM })] });
    expect(said(rows)).toEqual(["plan.md | Riley Moore | 2 comments", "Social posts | Claude Code, for Sam | Comment"]);
    expect(rows[0]).toMatchObject({ kind: "comment", body: "Second", count: 2, at: at(10) });
  });

  it("names everyone who commented, the one whose words show first", () => {
    const two = [comment("n-plan", at(10), "Newest"), comment("n-plan", at(9), "Before", { author: SAM }), comment("n-plan", at(8), "First")];
    expect(said(rowsOf({ comments: two }))).toEqual(["plan.md | Riley Moore and Sam Taylor | 3 comments"]);
    // The same person through an agent is somebody else here.
    expect(said(rowsOf({ comments: [...two, comment("n-plan", at(7), "By the way", { author: SAM, agent: CLAUDE })] }))).toEqual(["plan.md | Riley Moore and 2 others | 4 comments"]);
    expect(said(rowsOf({ comments: [comment("n-plan", at(10), "Done", { agent: OTTERFLO }), comment("n-plan", at(9), "Please do", { author: SAM })] }))).toEqual(["plan.md | Otterflo, for Riley, and Sam Taylor | 2 comments"]);
  });
});

describe("a change that History shows too", () => {
  /** An hour in Marketing, and what an agent did in a repository. */
  const log = new FakeLog("2026-12-26T15:00:00.000Z");
  const agents = runOf("r1", riley);
  log.hadFolder("tasks", "Marketing").hadFolder("Launch", "Marketing").hadFolder("Drafts", "Marketing");
  for (let index = 1; index <= 4; index += 1) log.later(1).make(agents, `t${index}`, "tasks", `MKT-${index} Write page ${index}.md`);
  for (const name of ["Cover", "Story", "Ad"]) log.hadFolder(name, "Marketing").later(1).make(sam, `${name} file`, name, "design.json");
  for (const name of ["one.png", "two.png", "three.png"]) log.later(1).make(sam, name, "Launch", name);
  log.had("plan", "Marketing", "launch-plan.md").later(1).save(alex, "plan").later(1).save(sam, "plan");
  log.had("roadmap", "Marketing", "roadmap.md").later(1).goBack(riley, "roadmap").later(1).rename(riley, "Drafts", "Old drafts");
  log.had("notes", "Marketing", "notes.md").later(1).move(sam, "notes", "Launch").had("faq", "Marketing", "faq.md").later(1).remove(riley, "faq");
  log.hadFolder("email", "Marketing", "launch-email").had("skill", "email", "SKILL.md").later(1).save(runOf("r2", alex), "skill").had("memory", "Marketing", "MEMORY.md").later(1).save(alex, "memory");
  const tree = log.tree();
  const branch = { ...repo("b-1", "2026-12-26T14:00:00.000Z"), person: { userId: alex.userId, name: alex.name } };

  it("is the same line there: the same name, by the same people, in the same order", () => {
    const { id, ...turn } = branch;
    const inHistory = { ...joinPages(log.history()), repoChanges: [{ ...turn, id: "turn-1", branchId: id, runId: "r3", turn: 1, routine: null, pushed: true, undo: null }] };
    const lines = changeEntries(inHistory, { tree, me: alex.userId, timeZone: "America/Chicago" }).flatMap(({ entries }) => entries);
    const rows = changedRows({ ...log.home(), repoChanges: [branch], comments: [] }, tree, alex.userId);
    const nameOf = ({ title, name }: ReturnType<typeof rowWords>) => [title, name];
    // Also once a title is read of its file.
    for (const title of [null, "How we launch"]) {
      expect(rows.map((row) => [...nameOf(rowWords(row, title)), rowWho(row)])).toEqual(lines.map((line) => [...nameOf(entryWords(line, { title })), line.by.text]));
    }
    expect(said(rows)).toEqual([
      "Marketing memory | You | Changed",
      "launch-email | Otterflo, for you | Changed",
      "faq.md | Riley Moore | Deleted",
      "notes.md | Sam Taylor | Moved",
      "Old drafts | Riley Moore | Renamed",
      "roadmap.md | Riley Moore | Restored",
      "launch-plan.md | Sam Taylor | Changed",
      "launch-plan.md | You | Changed",
      "3 files in Launch | Sam Taylor | Added",
      "3 designs | Sam Taylor | Added",
      "4 tasks | Otterflo, for Riley | Added",
      "Fix the invite email | Otterflo, for you | +42 \u22129",
    ]);
  });
});

describe("the whole list", () => {
  it("has files, repositories and comments together, newest first, whatever order they come in", () => {
    const rows = rowsOf({
      changes: [change("n-plan", at(7), person(SAM)), change("n-brief", at(11), person(SAM)), change("n-p1", at(9), person(SAM))],
      comments: [comment("n-plan", at(10), "Yes")],
      repoChanges: [repo("b-1", at(8)), repo("b-2", at(12))],
    });
    expect(rows.map((row) => row.at)).toEqual([at(12), at(11), at(10), at(9), at(8), at(7)]);
    expect(new Set(rows.map((row) => row.key)).size).toBe(rows.length);
  });

  it("stands 300 changes of many people since yesterday", () => {
    const ids = ["n-plan", "n-brief", "n-p1", "n-p2", "n-p3", "n-post"];
    const people = [ALEX, SAM, RILEY];
    const changes = Array.from({ length: 300 }, (_, index) => change(ids[index % ids.length]!, at(Math.floor(index / 13), (index * 7) % 60), index % 4 ? person(people[index % 3]!) : agent(people[index % 3]!, `run-${index % 9}`)));
    const rows = rowsOf({ changes, runs: Array.from({ length: 9 }, (_, index) => run(`run-${index}`)) });
    expect(new Set(rows.map((row) => row.key)).size).toBe(rows.length);
    expect(rows.map((row) => row.at)).toEqual(rows.map((row) => row.at).sort((a, b) => b.localeCompare(a)));
  });

  it("is empty for a person whose files nobody touched", () => {
    expect(rowsOf({})).toEqual([]);
  });
});

describe("a repository's row", () => {
  it("has the API's title and the most useful fact as its tag", () => {
    const tags = (patch: Partial<RepoChange>) => rowTags(rowsOf({ repoChanges: [repo("b-1", at(9), patch)] })[0]!).map((tag) => `${tag.tone} ${tag.text}`);
    expect(said(rowsOf({ repoChanges: [repo("b-1", at(9))] }))).toEqual(["Fix the invite email | Otterflo, for you | +42 \u22129"]);
    expect(tags({ pullRequest: pullRequest("merged") })).toEqual(["green Merged"]);
    expect(tags({ added: null, removed: null })).toEqual(["blue 3 files"]);
    expect(tags({ added: null, removed: null, files: 1 })).toEqual(["blue Changed"]);
    expect(tags({ added: null, removed: null, files: null })).toEqual([]);
  });

  it("opens the reader's own chat, else the pull request, else the repository's folder", () => {
    const leads = (patch: Partial<RepoChange>) => rowLeads(rowsOf({ repoChanges: [repo("b-1", at(9), patch)] })[0]!, tree);
    expect(leads({})).toEqual({ item: { kind: "chat", chat: { id: "chat-1" } } });
    expect(leads({ chatId: null, pullRequest: pullRequest() })).toEqual({ item: { kind: "pull", mountId: "m-1", number: 214, repo: "acme/console" } });
    expect(leads({ chatId: null })).toEqual({ item: { kind: "node", node: { id: "f-console", name: "console", kind: "folder" } } });
    expect(leads({ chatId: null, nodeId: null })).toBeNull();
  });
});

describe("where the other rows lead", () => {
  const leads = (row: ChangedRow | undefined, atWork: "working" | "waiting" | null = null) => rowLeads(row!, tree, atWork);
  const four = ["n-brief", "n-p1", "n-p2", "n-p3"].map((id, index) => change(id, at(9, index), agent(ALEX, "run-1")));

  it("opens a file, a design, or the file that was commented on", () => {
    expect(leads(rowsOf({ changes: [change("n-plan", at(9), person(SAM))] })[0])).toEqual({ item: { kind: "node", node: { id: "n-plan", name: "plan.md" } } });
    expect(leads(rowsOf({ changes: [change("n-post", at(9), person(SAM))] })[0])).toEqual({ item: { kind: "node", node: { id: "d-social", name: "Social posts" } } });
    expect(leads(rowsOf({ comments: [comment("n-plan", at(9), "Yes")] })[0])).toEqual({ item: { kind: "node", node: { id: "n-plan", name: "plan.md" } } });
  });

  it("opens the reader's own chat or task for several files, and their folder for someone else's", () => {
    expect(leads(rowsOf({ changes: four, runs: [run("run-1", { chatId: "chat-9" })] })[0])).toEqual({ item: { kind: "chat", chat: { id: "chat-9" } } });
    expect(leads(rowsOf({ changes: four, runs: [run("run-1", { taskId: "task-9" })] })[0])).toEqual({ item: { kind: "task", id: "task-9" } });
    expect(leads(rowsOf({ changes: four, runs: [run("run-1", { person: SAM })] })[0])).toEqual({ item: { kind: "node", node: { id: "f-launch", name: "Spring launch", kind: "folder" } } });
  });

  it("opens a file's own page while its agent works, and the chat once that waits for the reader", () => {
    const [row] = rowsOf({ changes: [change("n-plan", at(9), agent(ALEX, "run-1"))], runs: [run("run-1", { chatId: "chat-9" })] });
    expect(leads(row, "working")).toEqual({ item: { kind: "node", node: { id: "n-plan", name: "plan.md" } } });
    expect(leads(row, "waiting")).toEqual({ item: { kind: "chat", chat: { id: "chat-9" } } });
  });
});

describe("an agent still at it", () => {
  const working = (state: HomeRunWithLines["state"], whose = ALEX) =>
    rowAtWork(rowsOf({ changes: [change("n-plan", at(9), agent(whose, "run-1"))], runs: [run("run-1", { state, person: whose })] })[0]!, ALEX.userId, {});

  it("shows on the row of a file, and that it waits only to whom it waits for", () => {
    expect(working("working")).toBe("working");
    expect(working("waiting")).toBe("waiting");
    expect(working("waiting", SAM)).toBeNull();
    expect(working("open")).toBeNull();
    expect(rowTags(rowsOf({ changes: [change("n-plan", at(9), person(SAM))] })[0]!, "waiting")).toMatchObject([{ tone: "amber", text: "Waiting for you" }]);
  });

  it("shows on a repository's row by the reader's own chat", () => {
    const row = (chatId: string | null) => rowsOf({ repoChanges: [repo("b-1", at(9), { chatId })] })[0]!;
    expect(rowAtWork(row("chat-1"), ALEX.userId, { "chat-1": "waiting" })).toBe("waiting");
    expect(rowAtWork(row("chat-1"), ALEX.userId, {})).toBeNull();
    expect(rowAtWork(row(null), ALEX.userId, { "chat-1": "waiting" })).toBeNull();
  });
});

describe("thingOfRow", () => {
  it("is the one thing whose own title the row takes", () => {
    expect(thingOfRow(rowsOf({ changes: [change("n-plan", at(9), person(SAM))] })[0]!)?.nodeId).toBe("n-plan");
    expect(thingOfRow(rowsOf({ comments: [comment("n-plan", at(9), "Yes")] })[0]!)?.nodeId).toBe("n-plan");
    expect(thingOfRow(rowsOf({ repoChanges: [repo("b-1", at(9))] })[0]!)).toBeNull();
  });
});
