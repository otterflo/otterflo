import { describe, expect, it } from "vitest";
import { answer, APP, change, repo, REPOS, SITE } from "@/features/code/__tests__/code-app";
import type { CodeChanges } from "@/features/code/list";
import { MOST_TASKS } from "@/features/tasks/counts";
import type { TaskReader } from "@/features/tasks/task-display";
import type { TaskSummary } from "@/features/tasks/types";
import { at } from "@/lib/links";
import { codeInShort } from "../code-in-short";
import { tasksInShort } from "../tasks-in-short";

/** Monday, December 28, 2026. */
const MONDAY = new Date(2026, 11, 28, 9);
const alex: TaskReader = { me: "u-alex", asks: new Map() };

const task = (id: string, status: TaskSummary["status"], due: string | null = null, over: Partial<TaskSummary> = {}) =>
  ({ id, title: id, status, due, rank: "a0", assignee: null, reviewer: null, running: null, lastRun: null, startedBy: null, path: `/${id}.md`, ...over }) as unknown as TaskSummary;

describe("tasks on the page Apps", () => {
  const short = (tasks: TaskSummary[], reader = alex) => {
    const { columns, ...rest } = tasksInShort(tasks, reader, MONDAY);
    return { ...rest, columns: columns.map(({ status, tasks: those, count }) => [status, count, ...those.map(({ id }) => id)]) };
  };

  it("are what is due this week, late ones too, by status and the day that comes first on top", () => {
    const tasks = [
      task("A-1", "todo", "2027-01-02"),
      task("A-2", "todo", "2026-12-29"),
      task("A-3", "in_review", "2026-11-02"),
      task("A-4", "done", "2026-12-28"),
      task("A-5", "in_progress", "2027-01-04"),
      task("A-6", "in_progress"),
    ];
    expect(short(tasks)).toEqual({
      line: "3 due this week",
      target: at.dueTasks(),
      columns: [
        ["todo", "2", "A-2", "A-1"],
        ["in_progress", null],
        ["in_review", "1", "A-3"],
      ],
    });
  });

  it("are all that is open in a week with nothing due", () => {
    expect(short([task("A-1", "in_progress"), task("A-2", "todo", "2027-01-04"), task("A-3", "canceled", "2026-12-28")])).toEqual({
      line: "2 open",
      target: at.allTasks(),
      columns: [
        ["todo", "1", "A-2"],
        ["in_progress", "1", "A-1"],
        ["in_review", null],
      ],
    });
  });

  it("have a column for the backlog only with something in it, so the numbers add up to the line's", () => {
    const { line, columns } = short([task("A-1", "backlog", "2026-12-28"), task("A-2", "todo", "2026-12-28"), task("A-3", "in_review", "2026-12-28")]);
    expect(line).toBe("3 due this week");
    expect(columns.map(([status, count]) => [status, count])).toEqual([
      ["backlog", "1"],
      ["todo", "1"],
      ["in_progress", null],
      ["in_review", "1"],
    ]);
  });

  it("say so when the list was cut and more may be due", () => {
    const { line, columns } = short(Array.from({ length: MOST_TASKS }, (_, n) => task(`A-${n}`, "todo", "2026-12-28")));
    expect(line).toBe("5,000+ due this week");
    expect(columns[0]![1]).toBe("5,000+");
  });

  it("have no line with nothing open, and lead to the first page of tasks", () => {
    const nothing = { line: null, target: at.tasks(), columns: [] };
    expect(short([])).toEqual(nothing);
    expect(short([task("A-1", "done", "2026-12-28"), task("A-2", "canceled")])).toEqual(nothing);
    // A file that never read as a task isn't one.
    expect(short([task("", "todo", "2026-12-28"), task("A-3", null, "2026-12-28")])).toEqual(nothing);
  });
});

describe("code on the page Apps", () => {
  const has = { repos: REPOS, nothing: null };
  const read = (page: CodeChanges) => ({ rows: page.items, counts: page.counts, unread: page.unread });
  const one = change(214, "The customer list opens faster");
  const none = answer([]);

  it("is how many changes are open, and leads to the list of them", () => {
    const list = { target: at.changes("open"), quiet: null };
    expect(codeInShort(has, read(answer([one])))).toEqual({ line: "1 open change", ...list });
    expect(codeInShort(has, read(answer([one, change(218, "Fewer steps to invite")])))).toEqual({ line: "2 open changes", ...list });
    expect(codeInShort(has, read(answer([one], { counts: { open: 100, openCapped: true, merged: 0, byMount: { [APP]: 100 } } })))).toEqual({ line: "100+ open changes", ...list });
    // What the device knew before the repositories were read counts.
    expect(codeInShort({ repos: [], nothing: null }, read(answer([one]))).line).toBe("1 open change");
  });

  it("says that nothing is open, and leads to Code", () => {
    expect(codeInShort(has, read(none))).toEqual({ line: null, target: at.code(), quiet: "No open changes" });
  });

  it("says nothing while nobody knows", () => {
    const waits = { line: null, target: at.code(), quiet: null };
    expect(codeInShort({ repos: [], nothing: null }, undefined)).toEqual(waits);
    expect(codeInShort(has, undefined)).toEqual(waits);
    expect(codeInShort({ repos: [], nothing: null }, read(none))).toEqual(waits);
  });

  it("says why there is no code", () => {
    const code = { target: at.code() };
    expect(codeInShort({ repos: [], nothing: "not_connected" }, undefined)).toEqual({ ...code, line: "Not connected", quiet: "No code here yet" });
    expect(codeInShort({ repos: [], nothing: "no_repository" }, undefined)).toEqual({ ...code, line: null, quiet: "No code here yet" });
    expect(codeInShort({ repos: [], nothing: "not_set_up" }, undefined)).toEqual({ ...code, line: null, quiet: "GitHub isn't set up on this server" });
  });

  it("doesn't call it nothing when GitHub could be asked about no repository", () => {
    const unread = (mountId: string, reason: CodeChanges["unread"][number]["reason"] = "unreachable") => ({ mountId, reason });
    const all = answer([], { unread: [unread(APP), unread(SITE)] });
    expect(codeInShort(has, read(all)).quiet).toBe("GitHub didn't answer, so newer changes may be missing.");
    expect(codeInShort({ repos: [repo(APP, "acme-app", { status: "disconnected", statusReason: "suspended" })], nothing: null }, read(answer([], { unread: [unread(APP, "disconnected")] }))).quiet).toBe("The GitHub app is suspended on GitHub.");
    // It could be asked about the other one, and nothing is open there.
    expect(codeInShort(has, read(answer([], { unread: [unread(APP)] }))).quiet).toBe("No open changes");
    expect(codeInShort(has, read(answer([], { unread: [unread(SITE)] }))).quiet).toBe("No open changes");
    // What is known is shown.
    expect(codeInShort(has, read(answer([one], { unread: [unread(APP), unread(SITE)] }))).line).toBe("1 open change");
  });
});
