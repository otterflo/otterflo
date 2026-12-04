import type { QueryClient } from "@tanstack/react-query";
import { queryKeys } from "@/lib/api/queries";
import type { Chat, Team } from "@/lib/api/types";
import { at, urlIn } from "@/lib/links";
import type { StorageNode } from "@/lib/storage/types";
import { emptyTree, loadTree, type TreeState } from "@/lib/tree/tree-state";
import { pluginKeys } from "@/features/plugins/api";
import type { Account } from "@/features/plugins/types";
import { routineKeys } from "@/features/routines/api";
import type { Routine } from "@/features/routines/types";
import { type Source, sourceKeys } from "@/features/sources/api";
import { taskKeys } from "@/features/tasks/queries";
import type { Project, Task } from "@/features/tasks/types";

/*
 * Acme's sample items, for the item cards' dev gallery (./dev-gallery.tsx) and tests: a task, a
 * project, a design, files and folders, a chat, a routine, a database with a table and an app
 * account, as the API and the tree would give them. Made up; nothing here reaches the API.
 */

export const WORKSPACE_ID = "ws-acme";
export const SLUG = "acme";
/** The time the samples are seen at: the chat moved 4 minutes before. */
export const NOW = new Date("2026-12-03T10:00:00.000Z");

const id = (group: number, n: number) => `${group}0000000-0000-4000-8000-${String(n).padStart(12, "0")}`;

export const IDS = {
  marketing: id(1, 1),
  tasksFolder: id(1, 2),
  taskFile: id(1, 3),
  campaigns: id(1, 4),
  launchPlan: id(1, 5),
  projectsFolder: id(1, 6),
  springLaunch: id(1, 7),
  projectFile: id(1, 8),
  socialPosts: id(1, 9),
  manifest: id(1, 10),
  artboards: id(1, 11),
  brand: id(1, 15),
  project: id(2, 1),
  chat: id(3, 1),
  routine: id(4, 1),
  source: id(5, 1),
  account: id(6, 1),
};

const ALEX = { userId: "user-alex", name: "Alex Morgan", agent: null };

const node = (nodeId: string, parentId: string | null, kind: "file" | "folder", path: string, extra: Partial<StorageNode> = {}): StorageNode => ({
  id: nodeId,
  parentId,
  rootId: IDS.marketing,
  kind,
  name: path.split("/").pop()!,
  path,
  updatedAt: "2026-12-02T16:00:00.000Z",
  updatedBy: ALEX,
  ...(kind === "file" ? { size: 1200, version: 1, mediaType: "text/markdown" } : {}),
  ...extra,
});

const TASK_PATH = "/Marketing/tasks/MKT-1 Find 10 social media videos for marketing inspiration.md";
const SPRING = "/Marketing/projects/Spring launch";
const SOCIAL = `${SPRING}/Social posts`;

/** The Marketing folder: tasks, a campaign plan, the Spring launch project and its Social posts design. */
export function itemsTree(): TreeState {
  const nodes: StorageNode[] = [
    node(IDS.marketing, null, "folder", "/Marketing"),
    node(IDS.tasksFolder, IDS.marketing, "folder", "/Marketing/tasks"),
    node(IDS.taskFile, IDS.tasksFolder, "file", TASK_PATH),
    node(IDS.campaigns, IDS.marketing, "folder", "/Marketing/campaigns"),
    node(IDS.launchPlan, IDS.campaigns, "file", "/Marketing/campaigns/Launch plan.md"),
    node(IDS.brand, IDS.campaigns, "file", "/Marketing/campaigns/brand.png", { mediaType: "image/png" }),
    node(IDS.projectsFolder, IDS.marketing, "folder", "/Marketing/projects"),
    node(IDS.springLaunch, IDS.projectsFolder, "folder", SPRING),
    node(IDS.projectFile, IDS.springLaunch, "file", `${SPRING}/project.md`),
    node(IDS.socialPosts, IDS.springLaunch, "folder", SOCIAL),
    node(IDS.manifest, IDS.socialPosts, "file", `${SOCIAL}/design.json`, { mediaType: "application/json" }),
    node(IDS.artboards, IDS.socialPosts, "folder", `${SOCIAL}/artboards`),
    ...["Instagram", "LinkedIn", "Story"].map((name, index) =>
      node(id(1, 12 + index), IDS.artboards, "file", `${SOCIAL}/artboards/${name}.html`, { mediaType: "text/html" }),
    ),
  ];
  return loadTree(emptyTree, { full: true, nodes, removed: [], cursor: "1" });
}

const team = (teamId: string, name: string, key: string, rootId: string): Team => ({
  id: teamId,
  name,
  key,
  color: "indigo",
  icon: "megaphone",
  rootId,
  isGeneral: false,
  memberCount: 3,
  isMember: true,
});

export const TEAMS: Team[] = [team("team-mkt", "Marketing", "MKT", IDS.marketing), team("team-fin", "Finance", "FIN", "root-finance")];

export const TASK: Task = {
  id: "MKT-1",
  title: "Find 10 social media videos for marketing inspiration",
  status: "in_progress",
  priority: "high",
  assignee: { type: "user", id: "user-sam", name: "Sam Taylor" },
  labels: [],
  due: "2026-12-04",
  rank: "a0",
  teamId: "team-mkt",
  projectId: IDS.project,
  path: TASK_PATH,
  updatedAt: "2026-12-03T09:00:00.000Z",
  error: null,
  nodeId: IDS.taskFile,
  running: null,
  lastRun: null,
  description: "Short videos, any platform.",
  version: 2,
  startedBy: null,
  createdAt: "2026-12-01T09:00:00.000Z",
  createdBy: ALEX,
  updatedBy: ALEX,
};

export const PROJECT: Project = {
  id: IDS.project,
  teamId: "team-mkt",
  name: "Spring launch",
  status: "in_progress",
  lead: { type: "user", id: "user-dana", name: "Dana Brooks" },
  targetDate: "2027-03-01",
  path: SPRING,
  nodeId: IDS.springLaunch,
  progress: { done: 3, total: 7 },
  error: null,
};

export const CHAT: Chat = {
  id: IDS.chat,
  workspaceId: WORKSPACE_ID,
  title: "Q4 renewals",
  createdBy: "user-alex",
  createdAt: "2026-12-02T09:00:00.000Z",
  updatedAt: new Date(NOW.getTime() - 4 * 60_000).toISOString(),
};

export const ROUTINE = {
  id: IDS.routine,
  workspaceId: WORKSPACE_ID,
  name: "Weekly digest",
  state: "active",
  triggers: [{ id: "trigger-1", kind: "schedule", cron: "0 9 * * 1", timeZone: "UTC", nextAt: "2026-12-07T09:00:00.000Z" }],
} as unknown as Routine;

export const SOURCE = { id: IDS.source, workspaceId: WORKSPACE_ID, kind: "postgres", name: "Prod database", teamId: "team-mkt" } as unknown as Source;

export const ACCOUNT = {
  id: IDS.account,
  kind: "account",
  provider: "imap",
  providerName: "Email",
  name: "hello@acme.example",
  handle: "hello@acme.example",
} as unknown as Account;

/** Each kind's link, absolute, as the API's tools give it. */
export function itemUrls(origin: string): Record<string, string> {
  const url = (target: Parameters<typeof urlIn>[1]) => urlIn(SLUG, target, origin);
  return {
    task: url(at.task({ id: TASK.id!, title: TASK.title })),
    project: url(at.project(PROJECT)),
    design: url(at.file({ id: IDS.socialPosts, name: "Social posts" })),
    file: url(at.file({ id: IDS.launchPlan, name: "Launch plan.md" })),
    folder: url(at.file({ id: IDS.campaigns, name: "campaigns" })),
    chat: url(at.chat(CHAT)),
    routine: url(at.routine(ROUTINE)),
    plugin: url(at.database(SOURCE)),
    account: url(at.pluginAccount(ACCOUNT)),
    table: url(at.table(SOURCE, "public.contacts")),
    missing: url(at.task({ id: "MKT-404", title: "Gone" })),
    missingFile: url(at.file({ id: id(9, 9), name: "Old notes.md" })),
  };
}

/** Puts the samples where the item cards' queries read them. */
export function seedItems(client: QueryClient): void {
  client.setQueryData(queryKeys.teams(WORKSPACE_ID), TEAMS);
  client.setQueryData(taskKeys.detail(WORKSPACE_ID, TASK.id!), TASK);
  client.setQueryData(taskKeys.projects(WORKSPACE_ID), [PROJECT]);
  client.setQueryData(queryKeys.chat(CHAT.id), CHAT);
  client.setQueryData(routineKeys.detail(WORKSPACE_ID, ROUTINE.id), ROUTINE);
  client.setQueryData(sourceKeys.all(WORKSPACE_ID), [SOURCE]);
  client.setQueryData(pluginKeys.account(ACCOUNT.id), ACCOUNT);
}

/** An item the person can't see, or that isn't there: its query answered 404. */
export function seedMissingTask(client: QueryClient, taskId: string): void {
  const query = client.getQueryCache().build(client, { queryKey: taskKeys.detail(WORKSPACE_ID, taskId) });
  query.setState({ ...query.state, status: "error", error: new Error(`Task ${taskId} not found.`), fetchStatus: "idle" });
}
