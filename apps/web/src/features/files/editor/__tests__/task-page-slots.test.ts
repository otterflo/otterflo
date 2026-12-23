import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { createElement, type ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { ActiveWorkspaceContext, type ActiveWorkspace } from "@/lib/api/use-workspace";
import type { ActivityFeed } from "@/features/tasks/task-activity";
import type { Project, Run, Task, TaskSummary } from "@/features/tasks/types";
import { node } from "@/test/fixtures";
import type { FileBodyProps } from "../file-body";
import type { TaskFileBodyProps } from "../task-file-body";

/*
 * A task's page is one page wherever it opens: Home's tab and the task page in Tasks both draw
 * the task file's body (task-file-body.tsx) in Home's editor, with the task's own parts (designs,
 * code, the folder agents work in, an agent's work in review) in both. Tasks gives it the run it
 * follows already and the activity's actions that open its agent picker.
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
  activity: [] as Record<string, unknown>[],
  latest: null as unknown,
}));

const feed = (latest: Run | null): ActivityFeed =>
  ({ activity: { data: [], isPending: false }, latest, followId: latest?.id ?? null, live: null }) as unknown as ActivityFeed;

vi.mock("@/features/tasks/task-files", () => ({
  useTaskFiles: () => ({ taskOf: () => seen.task, loading: false, failed: false, sharesId: () => false }),
  useSyncTaskNode: () => async () => undefined,
}));

vi.mock("@/features/tasks/task-activity", () => ({
  useActivityFeed: (_workspaceId: string, taskId: string | null, runningId: string | null) => {
    seen.feedCalls.push([taskId, runningId]);
    return { activity: { data: [], isPending: false }, latest: seen.latest, followId: null, live: null };
  },
  TaskActivity: (props: Record<string, unknown>) => {
    seen.activity.push(props);
    return createElement("div", { "data-activity": props.taskId });
  },
}));

// The task's own parts and the review have tests of their own; here they say what they were given.
vi.mock("@/features/tasks/task-sections", async (original) => ({
  ...(await original<typeof import("@/features/tasks/task-sections")>()),
  TaskOwnParts: (props: { folderPath: string | null; reviewing: boolean; task: Task }) =>
    createElement("div", { "data-own-parts": props.folderPath ?? "", "data-reviewing": String(props.reviewing), "data-task": props.task.id }),
  TaskRunReview: ({ run }: { run: Run }) => createElement("div", { "data-run-review": run.id }),
}));
vi.mock("@/features/design/review/design-review", () => ({
  DesignReviewFooter: ({ shortcuts }: { shortcuts: boolean }) => createElement("div", { "data-footer-keys": String(shortcuts) }),
}));

// The page editor loads Tiptap on first use; here it says what it was given.
vi.mock("../markdown-body", () => ({
  MarkdownBody: (props: FileBodyProps) => createElement("div", { "data-description": props.value, "data-editable": String(props.editable) }),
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
    review: null,
    reviewing: false,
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
  seen.latest = null;
});

describe("a task's page, in Home and in Tasks", () => {
  it("edits in place: the title, the description in the page editor and every property", () => {
    const html = page();
    expect(titleInput(html)).toMatch(/>Draft launch emails$/);
    expect(titleInput(html)).not.toContain("readOnly");
    expect(html).toContain('data-description="Three emails to the waitlist.');
    expect(html).toContain('data-editable="true"');
    expect(html).toContain('aria-label="Status: Todo"');
    expect(html).toContain('aria-label="Priority: High"');
    expect(html).not.toMatch(/aria-label="(Status|Priority)[^"]*"[^>]*disabled/);
  });

  it("shows the task's own parts in Home too: designs, code and the folder agents work in, then the activity", () => {
    const html = page();
    expect(html).toContain('data-own-parts="/Marketing/Projects/Spring launch"');
    expect(inOrder(html, ["data-description=", "data-own-parts=", 'data-activity="MKT-12"', "data-footer-keys="])).toBe(true);
    // Home follows the task itself, and has no agent picker to try again with.
    expect(seen.feedCalls[0]).toEqual(["MKT-12", null]);
    expect(seen.activity[0]?.onRetry).toBeUndefined();
    expect(html).toContain('data-footer-keys="true"');
  });

  it("takes from Tasks the run it follows, the picker's actions and the file's place, and leaves ⌘↵ to Start", () => {
    const onRetry = () => undefined;
    const html = page({
      slots: { feed: feed(null), activityActions: { onRetry }, enterKeyTaken: true, below: createElement("p", null, "The task file") },
    });
    // No second stream for the run: the page's own feed is off.
    expect(seen.feedCalls[0]).toEqual([null, null]);
    expect(seen.activity[0]?.onRetry).toBe(onRetry);
    expect(inOrder(html, ["data-own-parts=", "The task file", 'data-activity="MKT-12"'])).toBe(true);
    expect(html).toContain('data-footer-keys="false"');
  });

  it("puts an agent's finished work in review above the description, and the folder away meanwhile", () => {
    seen.latest = FINISHED;
    const html = page({}, { ...TASK, status: "in_review" });
    expect(inOrder(html, ['aria-label="Title"', 'data-run-review="run-1"', "data-description="])).toBe(true);
    expect(html).toContain('data-reviewing="true"');
    expect(html).toContain('data-footer-keys="false"');
  });

  it("is read only where the file can't be written", () => {
    const html = page({ editable: false });
    expect(titleInput(html)).toMatch(/readOnly=""/);
    expect(html).toContain('data-editable="false"');
  });
});
