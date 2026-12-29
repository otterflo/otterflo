import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ActiveWorkspaceContext, type ActiveWorkspace } from "@/lib/api/use-workspace";
import { emptyTree } from "@/lib/tree/tree-state";
import type { Project, TaskSummary } from "../types";

/* What is known of a task, in one line under its title, and the rest in More. */

vi.mock("@/shell/use-open-item", () => ({ useOpenItem: () => ({ href: (item: { kind: string }) => `#${item.kind}`, open: () => undefined }) }));

vi.mock("@/lib/storage/workspace-storage", () => ({ useWorkspaceStorage: () => null, useTreeState: () => emptyTree }));

const { MoreFacts, TaskFacts } = await import("../task-facts");
const { taskDesignsQuery } = await import("../design-links");

const BLAKE = { type: "user" as const, id: "u-blake", name: "Blake Parker" };
const RILEY = { type: "user" as const, id: "u-riley", name: "Riley Moore" };
const OTTERFLO = { type: "agent" as const, id: "otterflo", name: "Otterflo" };
const ACTIVE: ActiveWorkspace = {
  me: { user: { id: BLAKE.id, name: BLAKE.name, email: "blake@acme.example", image: null }, workspaces: [], activeWorkspaceId: "ws-acme" },
  workspace: { id: "ws-acme", name: "Acme", slug: "acme", role: "member" },
};

const TASK: TaskSummary = {
  id: "CS-33",
  title: "Help article: exports",
  status: "todo",
  priority: null,
  assignee: null,
  labels: [],
  due: null,
  rank: null,
  teamId: "t-cs",
  projectId: null,
  path: "/Customer Success/tasks/CS-33 Help article exports.md",
  updatedAt: "2026-12-28T15:00:00.000Z",
  error: null,
  running: null,
  lastRun: null,
};
const HELP: Project = { id: "p-help", teamId: "t-cs", name: "Help articles", status: "in_progress", lead: null, targetDate: null, path: "/Customer Success/Help articles", nodeId: "n-help", progress: { done: 1, total: 3 }, error: null };

const draw = (element: ReturnType<typeof createElement>, client = new QueryClient()) =>
  renderToStaticMarkup(createElement(QueryClientProvider, { client }, createElement(ActiveWorkspaceContext, { value: ACTIVE }, element)));
const line = (task: Partial<TaskSummary> = {}, canChange = true) => draw(createElement(TaskFacts, { task: { ...TASK, ...task }, canChange, onChange: () => undefined }));

/** The words of each fact in the line, in order. */
const words = (html: string): string[] => [...html.matchAll(/<span data-cut=""[^>]*>([^<]*)<\/span>/g)].map(([, text]) => text!);

const look = { reader: { me: BLAKE.id, asks: new Map() }, now: new Date("2026-12-28T15:06:00.000Z"), pictures: new Map(), projects: new Map(), teams: new Map(), place: "none" as const };
const more = (task: Partial<TaskSummary> = {}, { canChange = true, project, designs }: { canChange?: boolean; project?: Project; designs?: unknown[] } = {}) => {
  const client = new QueryClient();
  if (designs) client.setQueryData(taskDesignsQuery("ws-acme", TASK.id!).queryKey, designs as never);
  return draw(createElement(MoreFacts, { task: { ...TASK, ...task }, look, project, canChange, onChange: () => undefined }), client);
};
const labels = (html: string) => [...html.matchAll(/<dt[^>]*>([^<]*)<\/dt>/g)].map(([, label]) => label);

beforeEach(() => {
  vi.useFakeTimers({ now: new Date("2026-12-28T15:06:00.000Z") });
});
afterEach(() => {
  vi.useRealTimers();
});

describe("the line under a task's title", () => {
  it("says its state, who has it and when it is due, and asks for what isn't set", () => {
    expect(words(line())).toEqual(["To do", "No one", "Add a date", "More"]);
    expect(words(line({ assignee: BLAKE, due: "2026-12-30" }))).toEqual(["To do", "You", "Wed, Dec 30", "More"]);
  });

  it("says who reviews it and that it is urgent, only when they do and it is", () => {
    expect(words(line({ reviewer: RILEY, priority: "urgent" }))).toEqual(["To do", "No one", "Add a date", "Riley reviews", "Urgent", "More"]);
    expect(words(line({ reviewer: BLAKE, priority: "high" }))).toEqual(["To do", "No one", "Add a date", "You review", "More"]);
  });

  it("names the agent that did the work, with the person it worked for in its tooltip", () => {
    const html = line({ status: "in_review", assignee: BLAKE, startedBy: BLAKE, lastRun: { status: "finished", changedFiles: 1, agent: { id: "otterflo", name: "Otterflo" } } });
    expect(words(html)[1]).toBe("Otterflo");
    expect(html).toContain('title="Otterflo for Blake Parker"');
  });

  it("has a late day in red, with the day it was", () => {
    const html = line({ due: "2026-12-25" });
    expect(words(html)[2]).toBe("Dec 25 · 3 days late");
    expect(/<button[^>]*aria-label="Due Dec 25[^>]*>/.exec(html)![0]).toContain("text-destructive");
    // What is finished isn't late anymore.
    expect(line({ due: "2026-12-25", status: "done" })).not.toContain("text-destructive");
  });

  it("colors only what goes on and what is done", () => {
    const chip = (status: TaskSummary["status"]) => /class="[^"]*?(bg-chip|bg-tag-blue|bg-tag-green|bg-tag-amber)/.exec(line({ status }))?.[1];
    expect([chip("in_progress"), chip("done"), chip("in_review"), chip("todo"), chip(null)]).toEqual(["bg-tag-blue", "bg-tag-green", "bg-chip", "bg-chip", "bg-chip"]);
  });

  it("gives someone who may only read the same words, without what asks for something", () => {
    const html = line({ assignee: OTTERFLO, reviewer: RILEY }, false);
    expect(words(html)).toEqual(["To do", "Otterflo", "Riley reviews", "More"]);
    // Only More opens something.
    expect(html.match(/<button/g)).toHaveLength(1);
  });
});

describe("More", () => {
  it("has all the rest, for someone who can change it", () => {
    expect(labels(more())).toEqual(["ID", "Priority", "Labels", "Reviewer"]);
    const html = more({ priority: "high", labels: ["launch", "help"], createdAt: "2026-12-25T22:20:00.000Z", createdBy: { userId: RILEY.id, name: RILEY.name, agent: null } }, { project: HELP });
    expect(labels(html)).toEqual(["ID", "Priority", "Labels", "Reviewer", "Project", "Agents work in", "Created by"]);
    expect(html).toContain(`title="Customer Success / Help articles"`);
    expect(html).toContain("launch, help");
    expect(html).toContain('href="#project"');
    expect(html).toMatch(/Riley Moore<\/bdi>/);
  });

  it("leaves out what nobody set for someone who can't", () => {
    expect(labels(more({}, { canChange: false }))).toEqual(["ID"]);
    expect(labels(more({ labels: ["help"], reviewer: RILEY }, { canChange: false }))).toEqual(["ID", "Labels", "Reviewer"]);
  });

  it("offers a design to someone who can change it, while the task has none", () => {
    expect(more({}, { designs: [] })).toContain("Add a design");
    expect(labels(more({}, { designs: [], canChange: false }))).toEqual(["ID"]);
    // Those it has stand under its description.
    expect(labels(more({}, { designs: [{ nodeId: "n-1", name: "Launch page", path: "/Marketing/Launch page" }] }))).not.toContain("Designs");
  });

  it("says where a subagent's task came from, and for whom an agent made it", () => {
    const html = more({
      createdBy: { userId: BLAKE.id, name: BLAKE.name, agent: { id: "otterflo", name: "Otterflo" } },
      parent: { id: "CS-30", title: "Help articles for January" },
      helperOf: { runId: null, leadAgent: { id: "otterflo", name: "Otterflo" }, leadTaskId: "CS-30", startedFor: BLAKE.name },
    });
    expect(labels(html)).toContain("Started from");
    expect(html).toContain("Help articles for January");
    expect(html).toContain("Otterflo for Blake Parker");
  });

  it("names a task its reader can't open only by its ID", () => {
    const html = more({ parent: { id: "HR-4", title: null }, helperOf: { runId: null, leadAgent: { id: "otterflo", name: "Otterflo" }, leadTaskId: "HR-4", startedFor: BLAKE.name } });
    expect(html).toContain("HR-4");
    expect(html).not.toContain('href="#task"');
  });
});
