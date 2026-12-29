import { describe, expect, it } from "vitest";
import type { ChangeEntry, FilesEntry } from "@/features/changes/change-entries";
import type { HistoryAnswer } from "@/features/changes/history-answer";
import { clockTime } from "@/lib/time";
import { askingOf, canAskAbout, wordsIn, type Said } from "../asking";
import { answer, at, byAgent, change, linesOf, page, repoChange, routineChange, run, treeWith } from "./answers";

const TREE = treeWith(
  ["brief", "plan", "faq", "press"],
  [
    { id: "tasks", name: "tasks", kind: "folder", parentId: "m", rootId: "m" },
    { id: "task", name: "MKT-7 Write to customers.md", parentId: "tasks", rootId: "m" },
    { id: "launch", name: "Launch", kind: "folder", parentId: "m", rootId: "m" },
    { id: "project", name: "project.md", parentId: "launch", rootId: "m" },
    { id: "email", name: "email.md", parentId: "launch", rootId: "m" },
    { id: "post", name: "Faster list post", kind: "folder", parentId: "launch", rootId: "m" },
    { id: "manifest", name: "design.json", parentId: "post", rootId: "m" },
    { id: "artboards", name: "artboards", kind: "folder", parentId: "post", rootId: "m" },
    { id: "board", name: "cover.html", parentId: "artboards", rootId: "m" },
  ],
);
const lineOf = (from: HistoryAnswer): ChangeEntry => linesOf(from, TREE)[0]!;
const context = { tree: TREE, rootOfTeam: (teamId: string) => (teamId === "team-m" ? "m" : null) };
const said = (more: Partial<Said> = {}): Said => ({ title: "The brief", when: "Today, 8:09 AM", canChange: true, ...more });
const ask = (from: HistoryAnswer, more?: Partial<Said>) => askingOf(lineOf(from), said(more), context);
const nine = clockTime(at(9));

describe("what a question about a change is about", () => {
  it("is the file, with this one change of it: both versions and the words that came", () => {
    expect(ask(page([change(9, { fromVersion: 12, version: 14 })]), { text: "In January" })).toEqual({
      about: {
        kind: "node",
        id: "brief",
        label: "The brief",
        placeholder: "Ask for a change",
        parts: [{ kind: "change", label: `brief.md, ${nine}`, version: 14, fromVersion: 12, text: "In January" }],
      },
      chatId: null,
      focusId: "m",
    });
  });

  it("is the task, by the ID people know it by", () => {
    const task = page([change(9, { nodeId: "task", name: "MKT-7 Write to customers.md", path: "/Marketing/tasks/MKT-7 Write to customers.md", parentId: "tasks" })]);
    expect(ask(task)?.about).toMatchObject({ kind: "task", id: "MKT-7" });
  });

  it("is the design, with the artboards that changed", () => {
    const design = page([change(9, { nodeId: "board", name: "cover.html", path: "/Marketing/Launch/Faster list post/artboards/cover.html", parentId: "artboards", mediaType: "text/html", fromVersion: 3, version: 4 })]);
    expect(ask(design)?.about).toMatchObject({
      kind: "node",
      id: "post",
      parts: [
        { kind: "change", place: "Today, 8:09 AM" },
        { kind: "artboard", fromVersion: 3, version: 4 },
      ],
    });
  });

  it("is a routine at one of its versions", () => {
    expect(ask(answer({ routineChanges: [routineChange(12, { version: 5, chatId: "chat-2" })] }))).toMatchObject({
      about: { kind: "routine", id: "digest", parts: [{ kind: "version", id: "5" }] },
      chatId: "chat-2",
      focusId: "m",
    });
  });

  it("is a pull request, or its branch before there is one", () => {
    const pullRequest = { number: 218, title: "The customer list opens faster", state: "open", draft: false, url: "https://github.com/acme/acme-app/pull/218" } as const;
    expect(ask(answer({ repoChanges: [repoChange(12, { pullRequest })] }))?.about).toMatchObject({ kind: "pull", id: "mount-1/218" });
    expect(ask(answer({ repoChanges: [repoChange(12)] }))?.about).toMatchObject({ kind: "branch", id: "branch-1" });
  });

  it("is the folder of several files, with each of them, and one of them when only that is meant", () => {
    const several = page(
      ["brief", "plan", "faq", "press"].map((nodeId, index) => change(9 - index, { nodeId, by: byAgent("run-1") })),
      null,
      { runs: [run("run-1")] },
    );
    const line = lineOf(several) as FilesEntry;
    const all = askingOf(line, said(), context);
    expect(all).toMatchObject({ about: { kind: "node", id: "m" }, chatId: "chat-1" });
    expect(all?.about.parts?.map(({ kind, id }) => `${kind} ${id}`)).toEqual(["file brief", "file plan", "file faq", "file press"]);
    const plan = line.things.find(({ nodeId }) => nodeId === "plan");
    expect(askingOf(line, said(), context, plan)?.about).toMatchObject({ kind: "node", id: "plan", parts: [{ kind: "change" }] });
  });

  it("is nothing for what is gone", () => {
    const gone = page([change(9, { nodeId: "old", name: "old.md", path: "/Marketing/old.md", kind: "delete", gone: true })]);
    expect(ask(gone)).toBeNull();
    expect(canAskAbout(lineOf(gone))).toBe(false);
    expect(canAskAbout(lineOf(page([change(9)])))).toBe(true);
  });
});

describe("where a question about a change goes", () => {
  it("is the reader's own chat that made it, never anybody else's", () => {
    const riley = { userId: "u_riley", name: "Riley Moore" };
    expect(ask(page([change(9, { by: byAgent("run-1") })], null, { runs: [run("run-1")] }))?.chatId).toBe("chat-1");
    expect(ask(page([change(9, { by: byAgent("run-2", riley) })], null, { runs: [run("run-2", { person: riley, chatId: null })] }))?.chatId).toBeNull();
  });

  it("is a new one in the project's folder for what is in a project", () => {
    expect(ask(page([change(9, { nodeId: "email", path: "/Marketing/Launch/email.md", parentId: "launch" })]))?.focusId).toBe("launch");
    expect(ask(page([change(9)]))?.focusId).toBe("m");
  });

  it("asks for no change from someone who can only read it", () => {
    expect(ask(page([change(9)]), { canChange: false })?.about.placeholder).toBe("Ask about this change");
  });
});

describe("the words that came with a change", () => {
  it("are what its picture has as new", () => {
    expect(wordsIn({ kind: "words", parts: [{ text: "The new invite screen " }, { text: "February", mark: "removed" }, { text: "January ", mark: "added" }] })).toBe("January");
    expect(wordsIn({ kind: "lines", lines: [{ text: "Gone", mark: "removed" }, { text: "Export your customers", mark: "added", heading: true }, { text: "Open Customers.", mark: "added" }] })).toBe("Export your customers\nOpen Customers.");
    expect(wordsIn({ kind: "rows", rows: [{ cells: ["Mugs", { before: "60", after: "80" }] }, { cells: ["Pots", "4"], mark: "removed" }, { cells: ["Plates", "9"] }, { cells: ["Glasses", "6"], mark: "added" }] })).toBe("Mugs | 80\nGlasses | 6");
  });

  it("are none for a picture, a list of files and what isn't read", () => {
    expect(wordsIn({ kind: "pair", height: 124 })).toBeUndefined();
    expect(wordsIn({ kind: "files", names: ["brief.md"] })).toBeUndefined();
    expect(wordsIn(null)).toBeUndefined();
  });
});
