import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { createElement, type ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { ActiveWorkspaceContext, type ActiveWorkspace } from "@/lib/api/use-workspace";
import type { Project, TaskSummary } from "../types";

/*
 * A task's Properties panel, the right column of the task page and of a task file in Files: a
 * row per property, then an agent's task's "Started from" and who created the task.
 */

vi.mock("@tanstack/react-router", async (original) => ({
  ...(await original<typeof import("@tanstack/react-router")>()),
  Link: ({ className, children }: { className?: string; children: ReactNode }) => createElement("a", { href: "#", className }, children),
}));

const { TaskPropertiesPanel } = await import("../task-properties-panel");

const ACTIVE: ActiveWorkspace = {
  me: { user: { id: "u-alex", name: "Alex Morgan", email: "alex@acme.example", image: null }, workspaces: [], activeWorkspaceId: "ws-acme" },
  workspace: { id: "ws-acme", name: "Acme", slug: "acme", role: "member" },
};

const SPRING: Project = {
  id: "p-spring",
  teamId: "t-marketing",
  name: "Spring launch",
  status: "in_progress",
  lead: null,
  targetDate: null,
  path: "/Marketing/Spring launch",
  nodeId: null,
  progress: { done: 2, total: 5 },
  error: null,
};

const TASK: TaskSummary & Record<string, unknown> = {
  id: "MKT-13",
  title: "Pricing table copy",
  status: "in_progress",
  priority: "high",
  assignee: { type: "agent", id: "opencode", name: "OpenCode" },
  labels: ["launch"],
  // This year's, whatever the year: the panel adds the year to any other.
  due: `${new Date().getFullYear()}-12-12`,
  rank: null,
  teamId: "t-marketing",
  projectId: SPRING.id,
  path: "/Marketing/Spring launch/tasks/MKT-13 Pricing table copy.md",
  updatedAt: "2026-12-06T10:00:00.000Z",
  error: null,
  running: null,
  lastRun: null,
  createdAt: "2026-12-06T09:00:00.000Z",
  createdBy: { userId: "u-alex", name: "Alex Morgan", agent: { id: "claude-code", name: "Claude Code" } },
  // An agent's task: Claude Code started it while working on MKT-12 (contracts/agent-swarms.md, "REST").
  parent: { id: "MKT-12", title: "Rebuild the pricing page" },
  helperOf: { runId: null, leadAgent: { id: "claude-code", name: "Claude Code" }, leadTaskId: "MKT-12", startedFor: "Alex Morgan" },
};

const panel = (task: TaskSummary, project?: Project) =>
  renderToStaticMarkup(
    createElement(
      QueryClientProvider,
      { client: new QueryClient() },
      createElement(ActiveWorkspaceContext, { value: ACTIVE }, createElement(TaskPropertiesPanel, { task, project, onChange: () => undefined })),
    ),
  );

/** The visible words, tags and entities gone. */
const textOf = (html: string) =>
  html
    .replace(/<[^>]+>/g, " ")
    .replace(/&#x27;/g, "'")
    .replace(/&amp;/g, "&")
    .replace(/\s+/g, " ")
    .trim();

describe("a task's Properties panel", () => {
  it("keeps the small project mark's own colors and respects a chosen icon", () => {
    const html = panel(TASK, SPRING);
    const mark = html.match(/<svg[^>]*data-kind="project"[^>]*>/)?.[0];
    expect(mark).toContain("size-3.5");
    expect(mark).not.toContain("fill-folder");
    const custom = panel(TASK, { ...SPRING, icon: "icon:of-seo:teal" });
    expect(custom).toContain('data-name="seo"');
    expect(custom).not.toContain('data-kind="project"');
  });

  it("lists a row per property, then where an agent's task was started from and who created it", () => {
    const html = panel(TASK, SPRING);
    expect(html).toMatch(/^<section aria-label="Properties"/);
    const order = [
      ">Properties</h2>",
      'aria-label="Status: In progress"',
      'aria-label="Priority: High"',
      'aria-label="Assignee: OpenCode"',
      'aria-label="Labels"',
      'aria-label="Due Dec 12"',
      "Spring launch",
      "Started from",
      "Created by",
    ].map((piece) => html.indexOf(piece));
    expect(order.every((position) => position >= 0)).toBe(true);
    expect([...order].sort((a, b) => a - b)).toEqual(order);
    const text = textOf(html);
    expect(text).toContain("Started from MKT-12 Rebuild the pricing page Claude Code");
    expect(text).toContain("Created by Claude Code for Alex Morgan");
  });

  it("leaves out Started from on a task no agent started, the reviewer off design requests, and a project it isn't in", () => {
    const { parent: _parent, helperOf: _helperOf, ...plain } = TASK;
    const text = textOf(panel(plain as TaskSummary));
    expect(text).not.toContain("Started from");
    expect(text).not.toContain("Reviewer");
    expect(text).not.toContain("Spring launch");
    expect(text).toContain("Created by");
  });
});
