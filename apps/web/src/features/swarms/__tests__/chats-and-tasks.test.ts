import { createElement, type ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import type { Chat } from "@/lib/api/types";
import type { TaskSummary } from "@/features/tasks/types";

vi.mock("@tanstack/react-router", async (original) => ({
  ...(await original<typeof import("@tanstack/react-router")>()),
  Link: ({ className, children }: { className?: string; children: ReactNode }) => createElement("a", { href: "#task", className }, children),
}));

const { standingLeadOf, standingState, standingText, withStandingLeads } = await import("../standing-lead");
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
    expect(standingText(chat("c1", { lead: { going: 2, total: 5 }, activeRun: { id: "r", status: "waiting_helpers" as never } }))).toBe("Waiting on 2 of 5");
    expect(standingText(chat("c2"))).toBeNull();
  });

  it("puts standing leads first in their own group, never under Pinned unless pinned", () => {
    const lead = chat("lead", { lead: { going: 1, total: 2 } });
    const groups = withStandingLeads([{ id: "own", label: null, chats: [chat("a"), lead] }]);
    expect(groups.map((group) => [group.id, group.label, group.chats.map((each) => each.id)])).toEqual([["own", null, ["lead", "a"]]]);
    expect(groups[0]!.chats[0]!.pinned).toBeUndefined();
    const shared = withStandingLeads([
      { id: "pinned", label: "Pinned", chats: [chat("p", { pinned: true })] },
      { id: "shared", label: "Shared with you", chats: [chat("s"), lead] },
    ]);
    expect(shared.map((group) => [group.id, group.chats.map((each) => each.id)])).toEqual([
      ["pinned", ["p"]],
      ["shared", ["lead", "s"]],
    ]);
    // A lead the person pinned stays where they put it.
    const pinnedLead = chat("pl", { pinned: true, lead: { going: 0, total: 1 } });
    const pinned = withStandingLeads([{ id: "pinned", label: "Pinned", chats: [chat("p", { pinned: true }), pinnedLead] }]);
    expect(pinned[0]!.chats.map((each) => each.id)).toEqual(["p", "pl"]);
    const none = [{ id: "own", label: null, chats: [chat("a")] }];
    expect(withStandingLeads(none)).toEqual(none);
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

  it("says Started from the lead's task, or from a chat, then its agent and state, in the task's Properties panel", () => {
    const fromTask = textOf(renderToStaticMarkup(createElement(StartedFromView, { of: { runId: "r", leadAgent: "Claude Code", leadTaskId: "DEV-12", startedFor: "Alex Morgan", parent: { id: "DEV-12", title: "Rebuild the pricing page" } }, leadState: leadStateWord("waiting_helpers") })));
    expect(fromTask).toBe("Started from DEV-12 Rebuild the pricing page Claude Code Waiting for its subagents");
    // A lead at work shows its sea between its name and its state.
    expect(renderToStaticMarkup(createElement(StartedFromView, { of: { runId: "r", leadAgent: "Claude Code", leadTaskId: "DEV-12", startedFor: "Alex Morgan", parent: null }, leadState: "Working" }))).toContain('data-state="working"');
    const fromChat = textOf(renderToStaticMarkup(createElement(StartedFromView, { of: { runId: "r", leadAgent: "Claude Code", leadTaskId: null, startedFor: "Alex Morgan", parent: null }, leadState: leadStateWord("finished") })));
    expect(fromChat).toBe("Started from a chat for Alex Morgan Claude Code · Done");
    expect(leadStateWord("running")).toBe("Working");
    expect(leadStateWord("something")).toBeNull();
  });

  it("lists a task lead's agents with their states", () => {
    expect(agentTaskState(task("DEV-13", { running: { runId: "r", agentName: "OpenCode", startedFor: "Alex Morgan", startedAt: "x" }, lastRun: { status: "running", changedFiles: 0 } }))).toEqual({ label: "Working", working: true, waiting: false });
    expect(agentTaskState(task("DEV-14", { running: { runId: "r", agentName: "OpenCode", startedFor: "Alex Morgan", startedAt: "x" }, lastRun: { status: "waiting_approval", changedFiles: 0 } }))).toEqual({ label: "Needs you", working: true, waiting: true });
    expect(agentTaskState(task("DEV-15", { status: "in_review" }))).toMatchObject({ label: "Ready for review" });
    expect(agentTaskState(task("DEV-16", { lastRun: { status: "failed", changedFiles: 0 } }))).toMatchObject({ label: "Failed" });
    expect(agentTaskState(task("DEV-17", { status: "done" }))).toMatchObject({ label: "Done" });
    const html = renderToStaticMarkup(createElement(AgentsItStartedView, { tasks: [task("DEV-13", { title: "Pricing table component", status: "in_review" }), task("DEV-19", { title: "Currency formatting", status: "done" })] }));
    expect(textOf(html)).toBe("Subagents it started 2 DEV-13 Pricing table component Ready for review DEV-19 Currency formatting Done");
    expect(renderToStaticMarkup(createElement(AgentsItStartedView, { tasks: [] }))).toBe("");
  });
});
