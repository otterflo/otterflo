import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { createElement, type ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { ActiveWorkspaceContext, type ActiveWorkspace } from "@/lib/api/use-workspace";
import { emptyTree, loadTree } from "@/lib/tree/tree-state";
import { CurrentActivityContext } from "@/shell/open-item";
import type { FilePageProps } from "@/features/files/editor/file-page";
import { fullTree, node } from "@/test/fixtures";
import type { TaskLook } from "../task-look";
import type { Project, Task, TaskSummary } from "../types";

/*
 * In Tasks, a task's page and a project's page edit as Files does, in its editor: a task's page is its
 * file's page (features/files/editor/file-page.tsx) under a header that says where the task is, and a
 * project's Overview is its project.md there, under an editable name and icon. No read-only views of their own.
 */

const seen = vi.hoisted(() => ({ filePages: [] as FilePageProps[], params: {} as Record<string, string>, search: {} as Record<string, unknown> }));

// The editor itself is Home's (its own tests); here it shows what the page gave it.
vi.mock("@/features/files/editor/file-page", () => ({
  FilePage: (props: FilePageProps) => {
    seen.filePages.push(props);
    return createElement(
      "section",
      { "data-file-page": props.nodeId ?? "none" },
      // The page's action sits among the file's controls (FileBarControls' action slot).
      props.bar?.(createElement("span", { "data-file-controls": "" }, props.action)),
    );
  },
}));

// The ··· of project.md, which a project's Tasks and Files have too.
vi.mock("@/features/files/editor/file-menu", () => ({ FileMenu: () => createElement("span", { "data-file-menu": "" }), FileMenuView: () => null }));

vi.mock("@tanstack/react-router", async (original) => ({
  ...(await original<typeof import("@tanstack/react-router")>()),
  Link: ({ className, children }: { className?: string; children: ReactNode }) => createElement("a", { href: "#", className }, children),
  useParams: () => seen.params,
  useSearch: () => seen.search,
  useNavigate: () => () => undefined,
}));

vi.mock("@/lib/use-canonical-address", () => ({ useCanonicalAddress: () => undefined }));
vi.mock("@/shell/use-open-item", () => ({ useOpenItem: () => ({ openNode: () => undefined, from: "tasks" }) }));
vi.mock("@/shell/runtime/workspace-runtime", () => ({ useAgentActivity: () => ({ nodes: new Set<string>() }) }));
vi.mock("@/features/files/use-teams", () => ({ useCanWrite: () => () => true }));
vi.mock("@/features/files/files-store", async (original) => ({
  ...(await original<typeof import("@/features/files/files-store")>()),
  useFilesState: () => ({ drafts: {} }),
}));

const tree = vi.hoisted(() => ({ state: null as unknown }));
vi.mock("@/lib/storage/workspace-storage", () => ({
  useWorkspaceStorage: () => null,
  useTreeState: () => tree.state,
}));

const session = vi.hoisted(() => ({ now: null as unknown }));
vi.mock("@/features/sessions/session-marker", () => ({ useSession: () => session.now, SessionMarkerView: () => "Resuming" }));
vi.mock("@/features/sessions/start-fresh", () => ({ StartFreshDialog: () => null, StartFreshLabel: () => "Start fresh" }));

const { TaskPage } = await import("../task-page");
const { ProjectPage } = await import("../project-page");
const { ProjectRows } = await import("../projects-page");
const { ListView, statusGroups } = await import("../list-view");
const { projectsQuery, taskQuery, tasksQuery } = await import("../queries");

const WS = "ws-acme";
const ACTIVE: ActiveWorkspace = {
  me: { user: { id: "u-alex", name: "Alex Morgan", email: "alex@acme.example", image: null }, workspaces: [], activeWorkspaceId: WS },
  workspace: { id: WS, name: "Acme", slug: "acme", role: "member" },
};

const SPRING: Project = {
  id: "a7f1de22-d0d7-42a9-be61-be99df2d31a4",
  teamId: "t-marketing",
  name: "Spring launch",
  status: "in_progress",
  lead: null,
  targetDate: null,
  path: "/Marketing/Projects/Spring launch",
  nodeId: "spring",
  icon: null,
  progress: { done: 1, total: 3 },
  error: null,
};

const SUMMARY: TaskSummary = {
  id: "MKT-12",
  title: "Draft launch emails",
  status: "todo",
  priority: "high",
  assignee: null,
  labels: [],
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
};
const TASK: Task = {
  ...SUMMARY,
  nodeId: "task-node",
  description: "Three emails to the waitlist.",
  version: 4,
  startedBy: null,
  createdAt: "2026-12-06T09:00:00.000Z",
  createdBy: { userId: "u-alex", name: "Alex Morgan", agent: null },
  updatedBy: null,
};

tree.state = loadTree(
  emptyTree,
  fullTree([
    node({ id: "m", name: "Marketing", kind: "folder" }),
    node({ id: "m-projects", name: "Projects", kind: "folder", parentId: "m", rootId: "m", path: "/Marketing/Projects" }),
    node({ id: "spring", name: "Spring launch", kind: "folder", parentId: "m-projects", rootId: "m", path: SPRING.path }),
    node({ id: "project-md", name: "project.md", parentId: "spring", rootId: "m", path: `${SPRING.path}/project.md` }),
    node({ id: "spring-tasks", name: "tasks", kind: "folder", parentId: "spring", rootId: "m", path: `${SPRING.path}/tasks` }),
    node({ id: "task-node", name: "MKT-12 Draft launch emails.md", parentId: "spring-tasks", rootId: "m", path: SUMMARY.path }),
  ]),
);

function render(page: () => ReactNode, project = SPRING, task = TASK): string {
  const client = new QueryClient();
  client.setQueryData(taskQuery(WS, "MKT-12").queryKey, task);
  client.setQueryData(projectsQuery(WS).queryKey, [project]);
  client.setQueryData(tasksQuery(WS, { projectId: SPRING.id }).queryKey, [SUMMARY]);
  return renderToStaticMarkup(
    createElement(
      QueryClientProvider,
      { client },
      createElement(ActiveWorkspaceContext, { value: ACTIVE }, createElement(CurrentActivityContext, { value: "tasks" }, createElement(page))),
    ),
  );
}

/** Tasks as a list, by status, as a page of them draws it. */
function list(tasks: TaskSummary[], look: Partial<TaskLook> = {}, props: Partial<Parameters<typeof ListView>[0]> = {}): string {
  const all: TaskLook = { reader: { me: "u-alex", asks: new Map() }, now: new Date("2026-12-06T10:00:00.000Z"), pictures: new Map(), projects: new Map(), teams: new Map(), place: "team", ...look };
  const pointed = { key: null, ask: () => undefined, clear: () => false };
  return render(() => createElement(ListView, { groups: statusGroups(tasks), look: all, canChange: () => true, pointed, scroller: { current: null }, ...props }));
}

beforeEach(() => {
  seen.filePages.length = 0;
  seen.search = {};
  session.now = null;
});

/** The task's own items in ···, by name. */
const taskItems = () => seen.filePages[0]?.menu?.extra?.map((group) => group.map((entry) => entry.label));

describe("a task's page in Tasks", () => {
  it("is its file's page under a header that says where the task is", () => {
    seen.params = { taskId: "MKT-12" };
    const html = render(TaskPage);
    expect(seen.filePages).toHaveLength(1);
    const [file] = seen.filePages;
    expect(file).toMatchObject({ nodeId: "task-node", scoped: false });
    // Its project leads back, itself is where you are; then the file's controls, with nothing of the task's own among them.
    const order = ["Spring launch", "Draft launch emails", "data-file-controls"].map((piece) => html.indexOf(piece));
    expect(order.every((position) => position >= 0)).toBe(true);
    expect([...order].sort((a, b) => a - b)).toEqual(order);
    expect(file?.action).toBeUndefined();
    // What to do with the task, what is known of it and its description belong to the file's page.
    expect(html).not.toContain("Start with an agent");
    expect(html).not.toContain("Three emails to the waitlist.");
  });

  it("puts the task's own items first in the file's ···, whose Copy link copies this page", () => {
    seen.params = { taskId: "MKT-12" };
    render(TaskPage);
    const menu = seen.filePages[0]?.menu;
    expect(taskItems()).toEqual([["Open the task file"]]);
    // It says where the file is, from the task's own project on.
    expect(renderToStaticMarkup(menu?.extra?.[0]?.[0]?.content)).toContain(">tasks/MKT-12 Draft launch emails.md<");
    vi.stubGlobal("window", { location: { origin: "https://otterflo.acme.example" } });
    expect(menu?.linkOf?.()).toMatch(/^https:\/\/otterflo\.acme\.example\/.*\/tasks\/MKT-12/);
    vi.unstubAllGlobals();
  });

  it("offers the way back to To do only where an agent failed or was stopped", () => {
    seen.params = { taskId: "MKT-12" };
    const stuck: Task = { ...TASK, status: "in_progress", assignee: { type: "agent", id: "otterflo", name: "Otterflo" }, lastRun: { status: "failed", changedFiles: 0 } };
    render(TaskPage, SPRING, stuck);
    expect(taskItems()).toEqual([["Open the task file", "Move back to To do"]]);
    seen.filePages.length = 0;
    render(TaskPage, SPRING, { ...stuck, running: { runId: "run-2", agentName: "Otterflo", startedFor: "Alex Morgan", startedAt: "2026-12-06T10:00:00.000Z" } });
    expect(taskItems()).toEqual([["Open the task file"]]);
  });

  it("says in ··· how the agent's own place is, and in the header only that it is coming back", () => {
    seen.params = { taskId: "MKT-12" };
    session.now = { state: "paused", stateSince: "2026-12-06T10:00:00.000Z", endedAt: null };
    render(TaskPage);
    expect(taskItems()).toEqual([["Open the task file", "Start fresh"]]);
    const item = renderToStaticMarkup(seen.filePages[0]?.menu?.extra?.[0]?.[1]?.content);
    expect(item).toContain("Paused");
    expect(item).toMatch(/title="Paused since [^"]+\. The agent picks up right where it left off\."/);
    expect(seen.filePages[0]?.action).toBeUndefined();

    seen.filePages.length = 0;
    session.now = { state: "resuming", stateSince: null, endedAt: null };
    expect(render(TaskPage)).toContain("Resuming");
  });
});

describe("a project's page in Tasks", () => {
  it("changes its name and icon in place, and edits project.md in Home's editor on Overview", () => {
    seen.params = { project: "spring-launch-a7f1de22d0d742a9be61be99df2d31a4" };
    const html = render(ProjectPage);
    const name = /<textarea[^>]*aria-label="Project name"[^>]*>[^<]*/.exec(html)?.[0] ?? "";
    expect(name).toMatch(/>Spring launch$/);
    expect(name).not.toContain("readOnly");
    expect(html).toContain("Add icon");
    expect(html).toContain('data-name="project"');
    expect(seen.filePages).toHaveLength(1);
    expect(seen.filePages[0]).toMatchObject({ nodeId: "project-md" });
    // The tabs are the file's bar: its controls sit beside them.
    expect(html.indexOf("data-file-controls")).toBeGreaterThan(html.indexOf("Overview"));
    expect(html).not.toContain("Edit project.md");
  });

  it("opens a file picked in Files in Home's editor too", () => {
    seen.params = { project: "spring-launch-a7f1de22d0d742a9be61be99df2d31a4" };
    seen.search = { tab: "files", file: "task-node" };
    const html = render(ProjectPage);
    expect(seen.filePages).toHaveLength(1);
    expect(seen.filePages[0]?.nodeId).toBe("task-node");
    expect(seen.filePages[0]?.bar).toBeUndefined();
    expect(html).toContain('data-file-page="task-node"');
  });

  it("shares a chosen project mark across its header, project.md and the project list, keeping nested task status", () => {
    seen.params = { project: "spring-launch-a7f1de22d0d742a9be61be99df2d31a4" };
    seen.search = { tab: "files" };
    const project = { ...SPRING, icon: "icon:of-frontend:blue" };
    const html = render(ProjectPage, project);
    // Where it is, beside its name, and project.md among its files.
    expect(html.match(/data-name="frontend"/g)).toHaveLength(3);
    expect(html).toContain('data-status="todo"');
    expect(html).not.toContain('data-name="project"');
    const list = render(() => createElement(ProjectRows, { projects: [project, { ...SPRING, id: "second" }] }));
    expect(list).toContain('data-name="frontend"');
    expect(list).toContain('data-name="project"');
  });

  it.each(["team", "project"] as const)("keeps the task's status, its own icon and its project in a list where the row's place is the %s", (place) => {
    const html = list([{ ...SUMMARY, icon: "🦦" }], { place, projects: new Map([[SPRING.id, { ...SPRING, icon: "icon:of-rocket:red" }]]) });
    expect(html).toContain('data-status="todo"');
    expect(html).toContain("🦦");
    expect(html).toContain("Spring launch");
    // Inside one team folder every row's place is its project, with its icon. Elsewhere it is the team folder, and the project is one of the facts.
    expect(html.includes('data-name="rocket"')).toBe(place === "project");
  });
});

describe("First Light in live task and project views", () => {
  it("gives disclosure and quick create separate buttons, and leaves completed tasks folded", () => {
    const tasks: TaskSummary[] = [
      { ...SUMMARY, labels: ["Launch"] },
      { ...SUMMARY, id: "MKT-13", nodeId: "other-node", title: "Already done", status: "done" },
    ];
    const html = list(tasks, {}, { onAdd: () => undefined });
    expect(html).toMatch(/<button[^>]*aria-expanded="true"[^>]*>.*?To do.*?<\/button>/);
    expect(html).toMatch(/<button[^>]*aria-expanded="false"[^>]*>.*?Done.*?<\/button>/);
    expect(html).toContain('aria-label="New task in To do"');
    expect(html).toContain('aria-label="New task in Done"');
    expect(html).toContain('data-priority="high"');
    expect(html).toContain("Launch");
    expect(html).not.toContain("Already done");
  });

  it("keeps file recovery, priority and assignee in a row whose status was lost", () => {
    const broken: TaskSummary = {
      ...SUMMARY,
      status: null,
      assignee: { type: "user", id: "alex", name: "Alex Morgan" },
    };
    const html = list([broken]);
    expect(html).toContain("Needs fixing");
    expect(html).toContain("No status");
    expect(html).toContain("Draft launch emails");
    expect(html).toContain("Alex Morgan");
    expect(html).toContain('data-priority="high"');
  });

  it("displays the project's actual status and progress beside one icon trigger", () => {
    seen.params = { project: "spring-launch-a7f1de22d0d742a9be61be99df2d31a4" };
    const html = render(ProjectPage, {
      ...SPRING,
      status: "paused",
      lead: { type: "user", id: "alex", name: "Alex Morgan" },
      targetDate: "2027-03-10",
    });
    expect(html).toContain('aria-label="Lead: Alex Morgan"');
    expect(html).toContain('aria-label="Target Mar 10');
    expect(html).toContain("Paused");
    expect(html).toContain('aria-valuetext="1 of 3 done"');
    expect(html.match(/aria-label="Add icon"/g)).toHaveLength(1);
    expect(html).not.toContain(">Add icon<");
  });

  it("does not show an invalid progress range on an empty project", () => {
    seen.params = { project: "spring-launch-a7f1de22d0d742a9be61be99df2d31a4" };
    const html = render(ProjectPage, { ...SPRING, progress: { done: 0, total: 0 } });
    expect(html).toContain("No tasks yet");
    expect(html).not.toContain('role="progressbar"');
  });
});
