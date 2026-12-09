import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { createElement, type ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { ActiveWorkspaceContext, type ActiveWorkspace } from "@/lib/api/use-workspace";
import type { TaskSummary } from "@/features/tasks/types";
import { node } from "@/test/fixtures";
import type { FileBodyProps } from "../file-body";
import type { TaskFileBodyProps } from "../task-file-body";

/*
 * A task's page is one page wherever it opens: Home's tab and the task page in Tasks both draw
 * the task file's body (task-file-body.tsx) in Home's editor. Tasks adds its own parts through
 * slots: these tests check the page stays editable with them, and where each part goes.
 */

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
  projectId: null,
  path: "/Marketing/tasks/MKT-12 Draft launch emails.md",
  updatedAt: "2026-12-06T10:00:00.000Z",
  error: null,
  nodeId: "task-node",
  running: null,
  lastRun: null,
  createdAt: "2026-12-06T09:00:00.000Z",
  createdBy: { userId: "u-alex", name: "Alex Morgan", agent: null },
};

vi.mock("@/features/tasks/task-files", () => ({
  useTaskFiles: () => ({ taskOf: () => TASK, loading: false, failed: false, sharesId: () => false }),
  useSyncTaskNode: () => async () => undefined,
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

const ACTIVE: ActiveWorkspace = {
  me: { user: { id: "u-alex", name: "Alex Morgan", email: "alex@acme.example", image: null }, workspaces: [], activeWorkspaceId: "ws-acme" },
  workspace: { id: "ws-acme", name: "Acme", slug: "acme", role: "member" },
};

const FILE = "---\nid: MKT-12\ntitle: Draft launch emails\nstatus: todo\n---\n\nThree emails to the waitlist.\n";

function page(props: Partial<TaskFileBodyProps> = {}) {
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
    createElement(
      QueryClientProvider,
      { client: new QueryClient() },
      createElement(ActiveWorkspaceContext, { value: ACTIVE }, createElement(TaskFileBody, body)),
    ),
  );
}

const titleInput = (html: string) => /<input aria-label="Title"[^>]*>/.exec(html)?.[0] ?? "";

describe("a task's page with what Tasks adds", () => {
  it("edits in place: the title, the description in the page editor and every property", () => {
    const html = page({
      slots: { above: createElement("p", null, "Agent summary"), below: createElement("p", null, "Designs") },
    });
    expect(titleInput(html)).toContain('value="Draft launch emails"');
    expect(titleInput(html)).not.toContain("readOnly");
    expect(html).toContain('data-description="Three emails to the waitlist.');
    expect(html).toContain('data-editable="true"');
    expect(html).toContain('aria-label="Status: Todo"');
    expect(html).toContain('aria-label="Priority: High"');
    expect(html).not.toMatch(/aria-label="(Status|Priority)[^"]*"[^>]*disabled/);
  });

  it("puts the agent's work above the description, the task's parts under it, then Tasks' activity and footer", () => {
    const html = page({
      slots: {
        above: createElement("p", null, "Agent summary"),
        below: createElement("p", null, "Designs"),
        activity: (scroller) => createElement("p", { "data-scroller": String(Boolean(scroller)) }, "Tasks activity"),
        footer: createElement("p", null, "Approve footer"),
      },
    });
    const order = ['aria-label="Title"', "Agent summary", "data-description=", "Designs", "Tasks activity", "Approve footer"].map((piece) => html.indexOf(piece));
    expect(order.every((position) => position >= 0)).toBe(true);
    expect([...order].sort((a, b) => a - b)).toEqual(order);
    expect(html).toContain('data-scroller="true"');
  });

  it("is read only where the file can't be written, in Tasks as in Home", () => {
    const html = page({ editable: false, slots: { below: createElement("p", null, "Designs") } });
    expect(titleInput(html)).toMatch(/readOnly=""/);
    expect(html).toContain('data-editable="false"');
  });
});
