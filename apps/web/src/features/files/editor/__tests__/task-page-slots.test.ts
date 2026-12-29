import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { createElement, type ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { ActiveWorkspaceContext, type ActiveWorkspace } from "@/lib/api/use-workspace";
import type { RunAbove } from "@/features/tasks/run-facts";
import type { Project, Run, Task, TaskSummary } from "@/features/tasks/types";
import { node } from "@/test/fixtures";
import type { FileBodyProps } from "../file-body";
import type { TaskFileBodyProps } from "../task-file-body";

/*
 * A task's page is one page wherever it opens, from Tasks and from Files: the task file's body
 * (task-file-body.tsx), with its one action, what is known of the task, the agent at work on it or done
 * with it, its own parts (designs, code, what its agents gave to others) and its activity.
 */

const SPRING: Project = {
  id: "p-spring",
  teamId: "t-marketing",
  name: "Spring launch",
  status: "in_progress",
  lead: null,
  targetDate: null,
  path: "/Marketing/Projects/Spring launch",
  nodeId: null,
  progress: { done: 1, total: 3 },
  error: null,
};

const TASK: TaskSummary = {
  id: "MKT-12",
  title: "Draft launch emails",
  status: "todo",
  priority: "high",
  assignee: null,
  labels: ["launch"],
  due: null,
  rank: null,
  teamId: "t-marketing",
  projectId: SPRING.id,
  path: "/Marketing/Projects/Spring launch/tasks/MKT-12 Draft launch emails.md",
  updatedAt: "2026-12-06T10:00:00.000Z",
  error: null,
  nodeId: "task-node",
  running: null,
  lastRun: null,
  createdAt: "2026-12-06T09:00:00.000Z",
  createdBy: { userId: "u-alex", name: "Alex Morgan", agent: null },
};

const FULL = (summary: TaskSummary): Task => ({
  ...summary,
  nodeId: "task-node",
  description: "Three emails to the waitlist.",
  version: 4,
  startedBy: null,
  createdAt: "2026-12-06T09:00:00.000Z",
  createdBy: { userId: "u-alex", name: "Alex Morgan", agent: null },
  updatedBy: null,
});

const FINISHED = { id: "run-1", status: "finished" } as Run;

const seen = vi.hoisted(() => ({
  task: null as unknown,
  feedCalls: [] as Array<[string | null, string | null]>,
  items: [] as unknown[],
  activity: [] as Record<string, unknown>[],
  run: null as unknown,
  above: null as RunAbove | null,
  pickers: [] as Array<{ place: string; open: boolean }>,
}));

vi.mock("@/features/tasks/task-files", () => ({
  useTaskFiles: () => ({ taskOf: () => seen.task, loading: false, failed: false, sharesId: () => false }),
  useSyncTaskNode: () => async () => undefined,
  useCanChangeTask: () => () => true,
}));

vi.mock("@/features/tasks/task-activity", () => ({
  useActivityFeed: (_workspaceId: string, taskId: string | null, task: Task | null) => {
    seen.feedCalls.push([taskId, task?.running?.runId ?? null]);
    return { activity: { data: seen.items, isPending: false }, run: seen.run, live: null, cards: [], above: seen.above };
  },
  TaskActivity: (props: Record<string, unknown>) => {
    seen.activity.push(props);
    return createElement("div", { "data-activity": props.taskId });
  },
}));

// The parts have tests of their own. Here they say what they were given.
vi.mock("@/features/tasks/task-run", () => ({
  TaskRun: ({ why, run, onStart, onMoveBack }: { why: RunAbove; run: Run; onStart?: () => void; onMoveBack?: () => void }) =>
    createElement("div", { "data-task-run": why, "data-run": run.id, "data-starts": String(Boolean(onStart)), "data-moves-back": String(Boolean(onMoveBack)) }),
}));
vi.mock("@/features/tasks/task-sections", () => ({
  TaskOwnParts: ({ folderPath, task, canChange }: { folderPath: string | null; task: Task; canChange: boolean }) =>
    createElement("div", { "data-own-parts": folderPath ?? "", "data-task": task.id, "data-can-change": String(canChange) }),
}));
vi.mock("@/features/tasks/work-done", () => ({
  WorkDone: ({ run, shown, canChange }: { run: Run; shown: boolean; canChange: boolean }) => createElement("div", { "data-work-of": run.id, "data-shown": String(shown), "data-can-change": String(canChange) }),
}));
vi.mock("@/features/github/task-code", () => ({ TaskRunGithub: () => null }));

// The page editor loads Tiptap on first use; here it says what it was given.
vi.mock("../markdown-body", () => ({
  MarkdownBody: (props: FileBodyProps) => createElement("div", { "data-description": props.value, "data-editable": String(props.editable) }),
}));

vi.mock("@/features/tasks/agent-picker", () => ({
  AgentPicker: ({ trigger, ...props }: { trigger: ReactNode; place: string; open: boolean }) => {
    seen.pickers.push(props);
    return trigger;
  },
}));

vi.mock("@tanstack/react-router", async (original) => ({
  ...(await original<typeof import("@tanstack/react-router")>()),
  Link: ({ className, children }: { className?: string; children: ReactNode }) => createElement("a", { href: "#", className }, children),
}));

const { TaskFileBody } = await import("../task-file-body");
const { projectsQuery, taskQuery } = await import("@/features/tasks/queries");

const ACTIVE: ActiveWorkspace = {
  me: { user: { id: "u-alex", name: "Alex Morgan", email: "alex@acme.example", image: null }, workspaces: [], activeWorkspaceId: "ws-acme" },
  workspace: { id: "ws-acme", name: "Acme", slug: "acme", role: "member" },
};

const FILE = "---\nid: MKT-12\ntitle: Draft launch emails\nstatus: todo\n---\n\nThree emails to the waitlist.\n";

function page(props: Partial<TaskFileBodyProps> = {}, task: TaskSummary = TASK) {
  seen.task = task;
  const client = new QueryClient();
  client.setQueryData(taskQuery("ws-acme", "MKT-12").queryKey, FULL(task));
  client.setQueryData(projectsQuery("ws-acme").queryKey, [SPRING]);
  const body: TaskFileBodyProps = {
    node: node({ id: "task-node", name: "MKT-12 Draft launch emails.md", parentId: "m", rootId: "m", path: TASK.path, version: 4 }),
    value: FILE,
    onChange: () => undefined,
    onSaveNow: () => undefined,
    editable: true,
    mode: "rich",
    workspaceId: "ws-acme",
    saveState: "saved",
    hold: null,
    ...props,
  };
  return renderToStaticMarkup(
    createElement(QueryClientProvider, { client }, createElement(ActiveWorkspaceContext, { value: ACTIVE }, createElement(TaskFileBody, body))),
  );
}

const titleInput = (html: string) => /<textarea[^>]*aria-label="Title"[^>]*>[^<]*/.exec(html)?.[0] ?? "";
const inOrder = (html: string, pieces: string[]) => {
  const at = pieces.map((piece) => html.indexOf(piece));
  return at.every((position) => position >= 0) && at.every((position, index) => index === 0 || position > at[index - 1]!);
};

beforeEach(() => {
  seen.feedCalls.length = 0;
  seen.activity.length = 0;
  seen.run = null;
  seen.items = [];
  seen.above = null;
  seen.pickers.length = 0;
});

const button = (html: string, words: string) => new RegExp(`<button[^>]*>(?:<[^>]*>)*${words}`).exec(html)?.[0] ?? "";

describe("a task's page, wherever it opens", () => {
  it("edits in place: the title, the description in the page editor and what is known of the task", () => {
    const html = page();
    expect(titleInput(html)).toMatch(/>Draft launch emails$/);
    expect(titleInput(html)).not.toContain("readOnly");
    expect(html).toContain('data-description="Three emails to the waitlist.');
    expect(html).toContain('data-editable="true"');
    expect(html).toMatch(/<button[^>]*aria-label="Status: To do"/);
    expect(html).toMatch(/<button[^>]*aria-label="Assignee: No one"/);
    expect(inOrder(html, ['aria-label="Title"', "Start with an agent", 'data-slot="task-facts"', "data-description="])).toBe(true);
  });

  it("has the task's own parts and its activity under the description", () => {
    const html = page();
    expect(html).toContain('data-own-parts="/Marketing/Projects/Spring launch"');
    expect(inOrder(html, ["data-description=", "data-own-parts=", 'data-activity="MKT-12"'])).toBe(true);
    expect(seen.feedCalls[0]).toEqual(["MKT-12", null]);
  });

  it("starts an agent from the page itself, with ⌘↵ on that button and on no other", () => {
    const html = page();
    expect(button(html, "Start with an agent")).toContain('aria-keyshortcuts="Meta+Enter"');
    expect(seen.pickers[0]).toMatchObject({ place: "Spring launch", open: false });
    // The key works with the cursor anywhere on the page, and with it nowhere.
    expect(html).toMatch(/^<div[^>]*data-shortcut-scope="page"/);
  });

  it("stops the agent that works on it, and starts no second one", () => {
    const html = page({}, { ...TASK, status: "in_progress", running: { runId: "run-2", agentName: "Otterflo", startedFor: "Alex Morgan", startedAt: "2026-12-06T10:00:00.000Z" } });
    expect(button(html, "Stop")).toContain('aria-keyshortcuts="Meta+Period"');
    expect(html).not.toContain("Start with an agent");
    expect(seen.feedCalls[0]).toEqual(["MKT-12", "run-2"]);
  });

  it.each(["in_review", "done", "canceled"] as const)("starts no agent on a task that is %s", (status) => {
    expect(page({}, { ...TASK, status })).not.toContain("Start with an agent");
  });

  it("puts an agent's finished work above the description, which says then what was asked", () => {
    expect(page()).not.toContain("What was asked");
    seen.run = FINISHED;
    seen.above = "review";
    const html = page({}, { ...TASK, status: "in_review" });
    expect(inOrder(html, ['aria-label="Title"', 'data-task-run="review"', 'data-work-of="run-1" data-shown="true"', "What was asked", "data-description=", 'data-activity="MKT-12"'])).toBe(true);
    // The words over the description go with it: none where nothing was asked and nobody can write it.
    expect(page({ editable: false, value: "---\nid: MKT-12\n---\n" }, { ...TASK, status: "in_review" })).not.toContain("What was asked");
  });

  it("keeps what an agent changed under the description once nobody looks at it anymore", () => {
    seen.items = [{ type: "run", at: "", by: null, run: FINISHED }];
    const html = page({}, { ...TASK, status: "done" });
    expect(inOrder(html, ["data-description=", 'data-work-of="run-1" data-shown="false"', "data-own-parts="])).toBe(true);
  });

  const ME = { type: "user" as const, id: "u-alex", name: "Alex Morgan" };
  const SAM = { type: "user" as const, id: "u-sam", name: "Sam Taylor" };

  it("says it is done from the page, for the person it waits for and for nobody else", () => {
    const html = page({}, { ...TASK, status: "in_review", reviewer: ME });
    expect(button(html, "Mark done")).toContain('aria-keyshortcuts="Meta+Enter"');
    expect(page({}, { ...TASK, status: "in_review", reviewer: SAM })).not.toContain("Mark done");
    expect(page({ editable: false }, { ...TASK, status: "in_review", reviewer: ME })).not.toContain("Mark done");
  });

  it("asks a design's reviewer for a yes, or for what should change", () => {
    const asked = { ...TASK, status: "in_review" as const, design: "/Marketing/Launch post" };
    const html = page({}, { ...asked, reviewer: ME });
    expect(button(html, "Approve")).toContain('aria-keyshortcuts="Meta+Enter"');
    expect(button(html, "Request changes")).toContain('aria-keyshortcuts="Shift+Meta+Enter"');
    expect(html).not.toContain("Mark done");
    // With no reviewer, whoever can change the task looks at it.
    expect(page({}, asked)).toContain("Approve");
    expect(page({}, { ...asked, reviewer: SAM })).not.toContain("Approve");
    // Until it is in review somebody works on it, and an agent can start.
    expect(page({}, { ...asked, status: "todo", reviewer: ME })).toContain("Start with an agent");
  });

  it("puts an agent at work there too, and lets who can start another do so once it has ended", () => {
    seen.run = FINISHED;
    seen.above = "going";
    expect(page({}, { ...TASK, status: "in_progress", running: { runId: "run-1", agentName: "Otterflo", startedFor: "Alex Morgan", startedAt: "2026-12-06T10:00:00.000Z" } })).toContain('data-task-run="going" data-run="run-1" data-starts="false"');
    seen.above = "failed";
    expect(page({}, { ...TASK, status: "in_progress" })).toContain('data-task-run="failed" data-run="run-1" data-starts="true"');
    expect(page({ editable: false }, { ...TASK, status: "in_progress" })).toContain('data-starts="false" data-moves-back="false"');
  });

  it("is read only where the file can't be written: the same words, nothing to press", () => {
    const html = page({ editable: false });
    expect(titleInput(html)).toMatch(/readOnly=""/);
    expect(html).toContain('data-editable="false"');
    expect(html).toMatch(/<span[^>]*aria-label="Status: To do"/);
    expect(html).not.toMatch(/<button[^>]*aria-label="(Status|Assignee)/);
    expect(html).not.toContain("Add a date");
    expect(html).not.toContain("Start with an agent");
  });

  it("keeps the ID and the same facts over its raw text", () => {
    const html = page({ mode: "source" });
    expect(inOrder(html, [">MKT-12<", 'aria-label="Status: To do"', "Properties are edited above"])).toBe(true);
    expect(html).not.toContain("Start with an agent");
  });
});
