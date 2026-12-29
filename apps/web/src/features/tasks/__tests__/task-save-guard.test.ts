import { describe, expect, it, vi } from "vitest";
import { createTaskSaveCheck, needsCheck } from "../task-save-guard";
import type { TaskCheck } from "../types";

const PATH = "/Marketing/tasks/MKT-12 Draft launch emails.md";
const SAVED = "---\nid: MKT-12\ntitle: Draft launch emails\nstatus: in_progress\n---\n\nWrite three emails.\n";
const BROKEN = SAVED.replace("status: in_progress", "status: doing!");

const clean: TaskCheck = {
  task: true,
  error: null,
  recovered: false,
  fields: { id: "MKT-12", title: "Draft launch emails", status: "in_progress", priority: "none", assignee: null, labels: [], due: null },
};
const badStatus: TaskCheck = {
  task: true,
  error: 'The status "doing!" isn\'t one Otterflo knows. Pick Backlog, To do, In progress, In review, Done or Canceled.',
  recovered: false,
  fields: { ...clean.fields!, status: null },
};

describe("the save guard for task files", () => {
  it("asks only when the front matter changed", () => {
    expect(needsCheck(SAVED.replace("three", "two"), SAVED)).toBe(false);
    expect(needsCheck(BROKEN, SAVED)).toBe(true);
    expect(needsCheck(SAVED, undefined)).toBe(true);
  });

  it("lets description edits through without asking", async () => {
    const ask = vi.fn<(path: string, text: string) => Promise<TaskCheck>>();
    const check = createTaskSaveCheck(ask, PATH);
    expect(await check(SAVED.replace("three", "two"), SAVED)).toBeNull();
    expect(ask).not.toHaveBeenCalled();
  });

  it("holds text that doesn't read cleanly, with the status fix and the last good text", async () => {
    const ask = vi.fn(async (_path: string, text: string) => (text.includes("doing!") ? badStatus : clean));
    const check = createTaskSaveCheck(ask, PATH);
    const renamed = SAVED.replace("title: Draft launch emails", "title: Draft spring emails");
    expect(await check(renamed, SAVED)).toBeNull();
    const broken = renamed.replace("status: in_progress", "status: doing!");
    const hold = await check(broken, SAVED);
    expect(ask).toHaveBeenLastCalledWith(PATH, broken);
    expect(hold).toEqual({ text: broken, error: badStatus.error, status: true, lastGood: renamed });
  });

  it("offers Undo to the saved text when nothing read cleanly yet, and no status fix for other problems", async () => {
    const noId: TaskCheck = { task: true, error: "No id. Add one such as MKT-12.", recovered: false, fields: { ...clean.fields!, id: null } };
    const check = createTaskSaveCheck(async () => noId, PATH);
    const text = SAVED.replace("id: MKT-12\n", "");
    expect(await check(text, SAVED)).toEqual({ text, error: noId.error, status: false, lastGood: SAVED });
  });

  it("holds nothing when the API can't be asked or the path isn't a task", async () => {
    const offline = createTaskSaveCheck(async () => {
      throw new Error("offline");
    }, PATH);
    expect(await offline(BROKEN, SAVED)).toBeNull();
    const notTask = createTaskSaveCheck(async () => ({ task: false, error: null, recovered: null, fields: null }), PATH);
    expect(await notTask(BROKEN, SAVED)).toBeNull();
  });
});
