import { describe, expect, it } from "vitest";
import { inOrder, yoursFirst } from "../projects";
import type { Project, TaskSummary } from "../types";

/* The order of the Projects page. */

const project = (id: string, more: Partial<Project> = {}): Project => ({ id, teamId: "t", name: id, status: "in_progress", lead: null, targetDate: null, path: `/Marketing/Projects/${id}`, nodeId: id, icon: null, progress: { done: 0, total: 0 }, error: null, ...more }) as Project;
const task = (projectId: string, id: string, status: TaskSummary["status"] = "todo", type: "user" | "agent" = "user") => ({ id: `T-${projectId}`, projectId, status, assignee: { type, id, name: id } }) as TaskSummary;
const ALEX = { type: "user", id: "alex", name: "Alex Morgan" } as Project["lead"];
const names = (projects: readonly Project[]) => projects.map(({ id }) => id);

describe("projects", () => {
  it("stand by name, the finished ones last, and one that can't be read among the others", () => {
    const list = [project("C", { status: "completed" }), project("D", { status: null, error: "No status" }), project("B"), project("A", { status: "canceled" })];
    expect(names(inOrder(list))).toEqual(["B", "D", "A", "C"]);
  });

  it("begin with a person's own: those they lead, and those with work of theirs that isn't done", () => {
    const list = [project("Led", { lead: ALEX }), project("Works"), project("Was done"), project("An agent's"), project("Someone's")];
    const tasks = [task("Works", "alex"), task("Was done", "alex", "done"), task("An agent's", "alex", "todo", "agent"), task("Someone's", "sam")];
    const { yours, others } = yoursFirst(list, tasks, "alex");
    expect(names(yours)).toEqual(["Led", "Works"]);
    expect(names(others)).toEqual(["An agent's", "Someone's", "Was done"]);
  });
});
