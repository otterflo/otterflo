import { describe, expect, it } from "vitest";
import type { ChangeEntry, FilesEntry, RepoEntry } from "@/features/changes/change-entries";
import type { HistoryAnswer } from "@/features/changes/history-answer";
import { leadOf, leadOfMaker, leadToLines } from "../leads";
import { answer, at, byAgent, change, linesOf, page, repoChange, routineChange, run, treeWith } from "./answers";

const TREE = treeWith(
  ["brief", "plan", "faq", "press"],
  [
    { id: "tasks", name: "tasks", kind: "folder", parentId: "m", rootId: "m" },
    { id: "task", name: "MKT-7 Write to customers.md", parentId: "tasks", rootId: "m" },
    { id: "post", name: "Faster list post", kind: "folder", parentId: "m", rootId: "m" },
    { id: "manifest", name: "design.json", parentId: "post", rootId: "m" },
    { id: "launch", name: "Launch", kind: "folder", parentId: "m", rootId: "m" },
  ],
);
const lineOf = (from: HistoryAnswer): ChangeEntry => linesOf(from, TREE)[0]!;

describe("where a line leads", () => {
  it("is the file, at the version it was changed to", () => {
    expect(leadOf(lineOf(page([change(9, { version: 14 })])))).toEqual({ item: { kind: "node", node: { id: "brief", name: "brief.md", kind: "file" } }, version: { nodeId: "brief", version: 14 } });
  });

  it("is the newest of several saves, and none where a file only got another name", () => {
    const saves = page([change(9, { version: 14 }), change(8, { version: 13 })]);
    expect(leadOf(lineOf(saves))).toMatchObject({ version: { version: 14 } });
    const renamed = page([change(9, { kind: "rename", version: 14, fromVersion: 14, before: { name: "notes.md", path: "/Marketing/notes.md", parentId: "m" } })]);
    expect(leadOf(lineOf(renamed))).toEqual({ item: { kind: "node", node: { id: "brief", name: "brief.md", kind: "file" } } });
  });

  it("is a task's own page", () => {
    const line = lineOf(page([change(9, { nodeId: "task", name: "MKT-7 Write to customers.md", path: "/Marketing/tasks/MKT-7 Write to customers.md", parentId: "tasks" })]));
    expect(leadOf(line)).toMatchObject({ item: { kind: "task", id: "MKT-7", title: "Write to customers" }, version: { nodeId: "task", version: 2 } });
  });

  it("is the design, not one of its files, at the time it was changed", () => {
    const line = lineOf(page([change(9, { nodeId: "manifest", name: "design.json", path: "/Marketing/Faster list post/design.json", parentId: "post", mediaType: "application/json" })]));
    expect(leadOf(line)).toEqual({ item: { kind: "design", design: { id: "post", name: "Faster list post" } }, moment: { thing: "post", at: at(9) } });
  });

  it("is a routine, at the time it was changed", () => {
    expect(leadOf(lineOf(answer({ routineChanges: [routineChange(12)] })))).toEqual({ item: { kind: "routine", routine: { id: "digest", name: "Weekly bug digest" } }, moment: { thing: "digest", at: at(12) } });
  });

  it("is nowhere for what is gone, and for several things at once", () => {
    const gone = lineOf(page([change(9, { nodeId: "old", name: "old.md", path: "/Marketing/old.md", kind: "delete", gone: true, version: 2 })]));
    expect((gone as FilesEntry).happened).toBe("deleted");
    expect(leadOf(gone)).toBeNull();
    const several = lineOf(page(["brief", "plan", "faq", "press"].map((nodeId, index) => change(9 - index, { nodeId, by: byAgent("run-1") })), null, { runs: [run("run-1")] }));
    expect((several as FilesEntry).things).toHaveLength(4);
    expect(leadOf(several)).toBeNull();
  });
});

describe("where a change in a repository leads", () => {
  const pullRequest = { number: 218, title: "The customer list opens faster", state: "open", draft: false, url: "https://github.com/acme/acme-app/pull/218" } as RepoEntry["pullRequest"];
  const repo = (more: Parameters<typeof repoChange>[1] = {}) => lineOf(answer({ repoChanges: [repoChange(12, more)] })) as RepoEntry;

  it("is its pull request, then what the reader's own chat did there, then the repository", () => {
    expect(leadOf(repo({ pullRequest }))).toEqual({ item: { kind: "pull", mountId: "mount-1", repo: "acme-app", number: 218 } });
    expect(leadOf(repo())).toEqual({ item: { kind: "change", from: { chatId: "chat-1" }, mountId: "mount-1", repo: "acme-app" } });
    // Somebody else's work: which chat it was isn't told, so it can't be named.
    const theirs = repo({ chatId: null, runId: null, turn: null });
    expect(leadOf(theirs)).toHaveProperty("page");
    expect(JSON.stringify(leadOf(theirs))).not.toContain("chat");
  });

  it("shows the lines of the turn it was done in, else all of them", () => {
    expect(leadToLines(repo({ pullRequest }))).toMatchObject({ item: { tab: "turns" } });
    expect(leadToLines(repo({ pullRequest, runId: null, turn: null }))).toMatchObject({ item: { tab: "files" } });
    const two = lineOf(answer({ repoChanges: [repoChange(12, { id: "b", turn: 2 }), repoChange(11, { id: "a" })] })) as RepoEntry;
    expect(two.turns).toHaveLength(2);
    expect(leadToLines(two)).toMatchObject({ item: { kind: "change", tab: "files" } });
    expect(leadToLines(repo({ chatId: null, runId: null, turn: null }))).toHaveProperty("page");
  });
});

describe("where the one who did it leads", () => {
  it("is the reader's own chat or task", () => {
    const line = (more: Partial<HistoryAnswer["runs"][number]>) => lineOf(page([change(9, { by: byAgent("run-1") })], null, { runs: [run("run-1", more)] }));
    expect(leadOfMaker(line({}))).toEqual({ item: { kind: "chat", chat: { id: "chat-1" } } });
    expect(leadOfMaker(line({ chatId: null, taskId: "MKT-7" }))).toEqual({ item: { kind: "task", id: "MKT-7" } });
  });

  it("is nowhere for a person, and for somebody else's agent", () => {
    expect(leadOfMaker(lineOf(page([change(9)])))).toBeNull();
    const riley = { userId: "u_riley", name: "Riley Moore" };
    const theirs = page([change(9, { by: byAgent("run-2", riley) })], null, { runs: [run("run-2", { person: riley, chatId: null })] });
    expect(leadOfMaker(lineOf(theirs))).toBeNull();
  });

  it("is the routine for what one did", () => {
    const routine = { id: "digest", name: "Weekly bug digest" };
    const line = lineOf(page([change(9, { by: byAgent("run-3") })], null, { runs: [run("run-3", { routine, chatId: null })] }));
    expect(line.by.text).toBe("Weekly bug digest");
    expect(leadOfMaker(line)).toEqual({ item: { kind: "routine", routine } });
  });
});
