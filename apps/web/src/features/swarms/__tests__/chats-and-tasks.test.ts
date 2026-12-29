import { createElement, type ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import type { Chat } from "@/lib/api/types";
import type { TaskSummary } from "@/features/tasks/types";

vi.mock("@tanstack/react-router", async (original) => ({
  ...(await original<typeof import("@tanstack/react-router")>()),
  Link: ({ className, children }: { className?: string; children: ReactNode }) => createElement("a", { href: "#task", className }, children),
}));

const { standingLeadOf, standingState } = await import("../standing-lead");
const { AgentsItStartedView, StartedFromView, agentTaskState, helperOfTask, leadStateWord } = await import("../task-lines");

const textOf = (html: string) => html.replace(/<[^>]+>/g, " ").replace(/&#x27;/g, "'").replace(/\s+/g, " ").trim();

const chat = (id: string, overrides: Partial<Chat> & { lead?: unknown } = {}): Chat & { lead?: unknown } => ({
  id,
  workspaceId: "ws-acme",
  title: `Chat ${id}`,
  createdBy: "u-alex",
  createdAt: "2026-12-06T10:00:00.000Z",
  updatedAt: "2026-12-06T10:00:00.000Z",
  ...overrides,
});

describe("a lead that stays, in Chats", () => {
  it("reads the chat's lead, or none", () => {
    expect(standingLeadOf(chat("c1", { lead: { plan: "/Marketing/plans/Spring launch.md", going: 2, total: 5, needsYou: 0 } }))).toEqual({ plan: "/Marketing/plans/Spring launch.md", going: 2, total: 5, needsYou: 0 });
    expect(standingLeadOf(chat("c2"))).toBeNull();
    expect(standingLeadOf(chat("c3", { lead: { plan: "plans/x.md" } }))!.plan).toBeNull();
  });

  it("says its state: needing the person first, then waiting, working, idle", () => {
    const lead = { plan: null, going: 2, total: 5, needsYou: 0 };
    expect(standingState(chat("c1", { activeRun: { id: "r", status: "waiting_helpers" as never } }), lead)).toEqual({ kind: "waiting", going: 2, total: 5 });
    expect(standingState(chat("c1", { activeRun: { id: "r", status: "running" } }), { ...lead, going: 0 })).toEqual({ kind: "working" });
    expect(standingState(chat("c1", { activeRun: { id: "r", status: "waiting_approval" } }), lead)).toEqual({ kind: "needs_you" });
    expect(standingState(chat("c1"), { ...lead, needsYou: 1 })).toEqual({ kind: "needs_you" });
    expect(standingState(chat("c1"), { ...lead, going: 0 })).toEqual({ kind: "idle" });
  });
});

const task = (id: string, overrides: Partial<TaskSummary> & Record<string, unknown> = {}): TaskSummary => ({
  id,
  title: `Task ${id}`,
  status: "in_progress",
  priority: null,
  assignee: null,
  labels: [],
  due: null,
  rank: null,
  teamId: "t-eng",
  projectId: null,
  path: `/Engineering/tasks/${id}.md`,
  updatedAt: "2026-12-06T10:00:00.000Z",
  error: null,
  running: null,
  lastRun: null,
  ...overrides,
});

describe("an agent's task", () => {
  it("reads who started it", () => {
    expect(helperOfTask(task("DEV-13", { parent: { id: "DEV-12", title: "Rebuild the pricing page" }, helperOf: { runId: "run-lead", swarmId: "s-1", leadAgent: { id: "claude-code", name: "Claude Code" }, leadTaskId: "DEV-12", startedFor: "Alex Morgan" } }))).toEqual({
      runId: "run-lead",
      leadAgent: "Claude Code",
      leadTaskId: "DEV-12",
      startedFor: "Alex Morgan",
      parent: { id: "DEV-12", title: "Rebuild the pricing page" },
    });
    // A chat lead's: no task to link, and its chat never named.
    expect(helperOfTask(task("SALES-4", { helperOf: { runId: "run-chat", swarmId: "s-2", leadAgent: "Claude Code", leadTaskId: null, startedFor: "Alex Morgan" } }))).toMatchObject({ leadTaskId: null, parent: null, leadAgent: "Claude Code" });
    expect(helperOfTask(task("DEV-1"))).toBeNull();
  });

  it("says which task it was started from, or that it was a chat, then the lead's agent and its state", () => {
    const fromTask = textOf(renderToStaticMarkup(createElement(StartedFromView, { of: { runId: "r", leadAgent: "Claude Code", leadTaskId: "DEV-12", startedFor: "Alex Morgan", parent: { id: "DEV-12", title: "Rebuild the pricing page" } }, leadState: leadStateWord("waiting_helpers") })));
    expect(fromTask).toBe("DEV-12 Rebuild the pricing page Claude Code · Waiting for its subagents");
    // One in a folder the reader can't open has no title, and leads nowhere.
    const closed = renderToStaticMarkup(createElement(StartedFromView, { of: { runId: "r", leadAgent: "Claude Code", leadTaskId: "HR-4", startedFor: "Alex Morgan", parent: { id: "HR-4", title: "" } }, leadState: null }));
    expect(textOf(closed)).toBe("HR-4 Claude Code");
    expect(closed).not.toContain("<a");
    const fromChat = textOf(renderToStaticMarkup(createElement(StartedFromView, { of: { runId: "r", leadAgent: "Claude Code", leadTaskId: null, startedFor: "Alex Morgan", parent: null }, leadState: leadStateWord("finished") })));
    expect(fromChat).toBe("a chat for Alex Morgan Claude Code · Done");
    expect(leadStateWord("running")).toBe("Working");
    expect(leadStateWord("something")).toBeNull();
  });

  it("says how each of a task lead's subagents stands: its agent while that goes, else its task", () => {
    const running = { runId: "r", agentName: "OpenCode", startedFor: "Alex Morgan", startedAt: "x" };
    const alex = { type: "user", id: "u-alex", name: "Alex Morgan" } as const;
    const state = (id: string, overrides: Parameters<typeof task>[1], me = "u-alex") => agentTaskState(task(id, overrides), me);
    expect(state("DEV-13", { running, lastRun: { status: "running", changedFiles: 0 } })).toEqual({ label: null, tone: "gray", mark: "moving" });
    expect(state("DEV-14", { running, startedBy: alex, lastRun: { status: "waiting_approval", changedFiles: 0 } })).toEqual({ label: "Waiting for you", tone: "amber", mark: "moving" });
    expect(state("DEV-14", { running, startedBy: alex, lastRun: { status: "waiting_approval", changedFiles: 0 } }, "u-sam")).toEqual({ label: "Waiting for Alex", tone: "gray", mark: "still" });
    expect(state("DEV-20", { running, lastRun: { status: "queued", changedFiles: 0 } })).toEqual({ label: "Starting", tone: "gray", mark: "still" });
    expect(state("DEV-15", { status: "in_review" })).toEqual({ label: "In review", tone: "gray", mark: "status" });
    expect(state("DEV-16", { lastRun: { status: "failed", changedFiles: 0 } })).toEqual({ label: "Failed", tone: "red", mark: "status" });
    expect(state("DEV-18", { lastRun: { status: "stopped", changedFiles: 0 } })).toEqual({ label: "Stopped", tone: "gray", mark: "status" });
    expect(state("DEV-17", { status: "done", lastRun: { status: "failed", changedFiles: 0 } })).toEqual({ label: "Done", tone: "gray", mark: "status" });
  });

  it("lists them with a link to each", () => {
    const tasks = [task("DEV-13", { title: "Pricing table component", status: "in_review" }), task("DEV-19", { title: "Currency formatting", status: "done" })];
    const html = renderToStaticMarkup(createElement(AgentsItStartedView, { tasks, me: "u-alex", linkOf: (each: TaskSummary) => ({ href: `/w/acme/task/${each.id}`, onOpen: () => undefined }) }));
    expect(textOf(html)).toBe("Subagents it started 2 Pricing table component DEV-13 In review Currency formatting DEV-19 Done");
    expect(html).toContain('href="/w/acme/task/DEV-13"');
    expect(renderToStaticMarkup(createElement(AgentsItStartedView, { tasks: [], me: "u-alex" }))).toBe("");
  });
});
