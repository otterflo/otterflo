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
import { ApiError } from "@/lib/http/errors";
import { chatKeys } from "@/features/chats/api";
import { browseSql } from "@/features/sources/table-query";
import type { SchemaTable } from "@/features/sources/api";
import { taskKeys } from "@/features/tasks/queries";
import type { ActivityItem, Project, Task } from "@/features/tasks/types";

/*
 * Acme's sample records, for the chat component library (./dev-gallery.tsx) and tests: tasks in
 * every state and a run of related ones, a project, a canvas design and a CAD model, files and
 * folders, a chat, a routine, a database with a table and an app account, as the API and the tree
 * would give them, with what their open rows read. Made up; nothing here reaches the API.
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
  heroFront: id(1, 16),
  rearLogo: id(1, 17),
  sensor: id(1, 20),
  sensorManifest: id(1, 21),
  sensorModel: id(1, 22),
  sensorPreview: id(1, 23),
  project: id(2, 1),
  chat: id(3, 1),
  routine: id(4, 1),
  source: id(5, 1),
  account: id(6, 1),
};

const ALEX = { userId: "user-alex", name: "Alex Morgan", agent: null };
const SAM = { userId: "user-sam", name: "Sam Taylor", agent: null };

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

const TASK_PATH = "/Marketing/Tasks/MKT-1 Find 10 social media videos for marketing inspiration.md";
const SPRING = "/Marketing/Projects/Spring launch";
const SOCIAL = `${SPRING}/Social posts`;
const SENSOR = `${SPRING}/Acme sensor`;
const IMAGE = { mediaType: "image/png", size: 48_000 };

/** The Marketing folder: tasks, a campaign plan, the Spring launch project and its Social posts design. */
export function itemsTree(): TreeState {
  const nodes: StorageNode[] = [
    node(IDS.marketing, null, "folder", "/Marketing"),
    node(IDS.tasksFolder, IDS.marketing, "folder", "/Marketing/Tasks"),
    node(IDS.taskFile, IDS.tasksFolder, "file", TASK_PATH),
    node(IDS.campaigns, IDS.marketing, "folder", "/Marketing/campaigns"),
    node(IDS.launchPlan, IDS.campaigns, "file", "/Marketing/campaigns/Launch plan.md"),
    node(IDS.brand, IDS.campaigns, "file", "/Marketing/campaigns/brand.png", IMAGE),
    node(IDS.heroFront, IDS.campaigns, "file", "/Marketing/campaigns/hero-front.png", { ...IMAGE, updatedAt: "2026-12-03T08:00:00.000Z" }),
    node(IDS.rearLogo, IDS.campaigns, "file", "/Marketing/campaigns/rear-logo.png", { ...IMAGE, updatedAt: "2026-12-03T08:10:00.000Z" }),
    node(IDS.projectsFolder, IDS.marketing, "folder", "/Marketing/Projects"),
    node(IDS.springLaunch, IDS.projectsFolder, "folder", SPRING),
    node(IDS.projectFile, IDS.springLaunch, "file", `${SPRING}/project.md`),
    node(IDS.socialPosts, IDS.springLaunch, "folder", SOCIAL),
    node(IDS.manifest, IDS.socialPosts, "file", `${SOCIAL}/design.json`, { mediaType: "application/json" }),
    node(IDS.artboards, IDS.socialPosts, "folder", `${SOCIAL}/artboards`),
    ...["Instagram", "LinkedIn", "Story"].map((name, index) =>
      node(id(1, 12 + index), IDS.artboards, "file", `${SOCIAL}/artboards/${name}.html`, { mediaType: "text/html", updatedAt: "2026-12-03T09:00:00.000Z" }),
    ),
    node(IDS.sensor, IDS.springLaunch, "folder", SENSOR),
    node(IDS.sensorManifest, IDS.sensor, "file", `${SENSOR}/design.json`, { mediaType: "application/json" }),
    node(IDS.sensorModel, IDS.sensor, "file", `${SENSOR}/model.js`, { mediaType: "text/javascript" }),
    node(IDS.sensorPreview, IDS.sensor, "file", `${SENSOR}/preview.png`, { ...IMAGE, updatedAt: "2026-12-03T08:00:00.000Z" }),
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

/** A task in Acme's Marketing team, from MKT-1's fields. */
const task = (fields: Partial<Task> & Pick<Task, "id" | "title" | "status">): Task => ({
  ...TASK,
  assignee: null,
  due: null,
  priority: "none",
  running: null,
  lastRun: null,
  nodeId: id(7, Number(fields.id!.split("-")[1])),
  path: `/Marketing/Tasks/${fields.id} ${fields.title}.md`,
  ...fields,
});

const AGENT = { type: "agent" as const, id: "otterflo", name: "Otterflo" };
const SAM_REF = { type: "user" as const, id: "user-sam", name: "Sam Taylor" };
const DANA_REF = { type: "user" as const, id: "user-dana", name: "Dana Brooks" };
const ALEX_REF = { type: "user" as const, id: "user-alex", name: "Alex Morgan" };
const SWARM = "Swarm test (retry): check the product overview";

/**
 * Tasks in each state, beside MKT-1: to do, in review, a failed run, done, canceled, working, and a run of
 * four (MKT-7 to MKT-10). MKT-12 is late and has a name that doesn't break; MKT-13 is due today, in Arabic.
 */
export const TASKS: Task[] = [
  task({ id: "MKT-2", title: "Draft the launch-week emails", status: "todo", assignee: ALEX_REF, due: "2026-12-19" }),
  task({ id: "MKT-3", title: "Render print-quality views of the Acme sensor", status: "in_review", assignee: DANA_REF, due: "2026-12-20", lastRun: { status: "finished", changedFiles: 3 } }),
  task({ id: "MKT-4", title: "Check the product overview", status: "in_progress", assignee: AGENT, lastRun: { status: "failed", changedFiles: 0 } }),
  task({ id: "MKT-5", title: "Export the spring launch STEP files", status: "done", assignee: DANA_REF, updatedAt: "2026-12-02T15:00:00.000Z" }),
  task({ id: "MKT-6", title: "Old banner draft", status: "canceled" }),
  task({ id: "MKT-7", title: `${SWARM}: Marketing`, status: "in_review", assignee: AGENT }),
  task({ id: "MKT-8", title: `${SWARM}: Sales`, status: "in_review", assignee: AGENT }),
  task({ id: "MKT-9", title: `${SWARM}: Support`, status: "in_review", assignee: AGENT }),
  task({ id: "MKT-10", title: `${SWARM}: Product`, status: "in_progress", assignee: AGENT, running: { runId: "run-10", agentName: "Otterflo", startedFor: "Alex Morgan", startedAt: "2026-12-03T09:50:00.000Z" } }),
  task({ id: "MKT-11", title: "Draft the sensor install guide", status: "in_progress", assignee: SAM_REF, running: { runId: "run-11", agentName: "Otterflo", startedFor: "Sam Taylor", startedAt: "2026-12-03T09:40:00.000Z" } }),
  task({ id: "MKT-12", title: "spring-launch-2027-customer-list-export-with-every-field-we-have-and-then-some.csv has the wrong header", status: "todo", assignee: SAM_REF, due: "2026-11-30" }),
  task({ id: "MKT-13", title: "ترجمة صفحة الإطلاق إلى العربية (Acme)", status: "todo", assignee: ALEX_REF, due: "2026-12-03" }),
];

/** A run on a task, as its activity lists it. */
function runItem(taskId: string, status: "finished" | "failed", fields: { error?: string; changedFiles?: string[]; at: string }): ActivityItem {
  return {
    type: "run",
    at: fields.at,
    by: ALEX,
    run: {
      id: `run-${taskId}`,
      workspaceId: WORKSPACE_ID,
      kind: "task",
      chatId: null,
      taskId,
      agent: { id: "otterflo", name: "Otterflo", harness: "builtin" },
      model: { provider: "acme", id: "acme-1" },
      startedBy: { userId: "user-alex", name: "Alex Morgan" },
      status,
      mode: "auto",
      budget: { maxCostCents: 100, maxMinutes: 30 },
      usage: { inputTokens: 0, outputTokens: 0, costCents: null },
      sandbox: null,
      summary: null,
      error: fields.error ?? null,
      changedFiles: fields.changedFiles ?? [],
      conflicts: [],
      contentHidden: false,
      createdAt: fields.at,
      startedAt: fields.at,
      finishedAt: fields.at,
    } as ActivityItem["run"],
  };
}

/** What each task's page lists: MKT-3's run changed three pictures, MKT-4's failed. */
export const ACTIVITY: Record<string, ActivityItem[]> = {
  "MKT-3": [runItem("MKT-3", "finished", { at: "2026-12-03T08:20:00.000Z", changedFiles: ["/Marketing/campaigns/hero-front.png", "/Marketing/campaigns/rear-logo.png", "/Marketing/campaigns/brand.png"] })],
  "MKT-4": [runItem("MKT-4", "failed", { at: "2026-12-01T10:00:00.000Z", error: "The repo checkout failed\nfatal: could not read from remote repository (exit 128)" })],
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

/** The project's tasks, as its Tasks tab lists them: 3 done, 1 in review, 2 in progress, 1 to do. */
export const PROJECT_TASKS = (["done", "done", "done", "in_review", "in_progress", "in_progress", "todo"] as const).map((status, index) =>
  task({ id: `MKT-${30 + index}`, title: `Launch task ${index + 1}`, status }),
);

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
  nextRunAt: "2026-12-07T09:00:00.000Z",
  owner: { userId: "user-alex", name: "Alex Morgan" },
} as unknown as Routine;

/** The routine's last six weekly firings, one failed. */
const FIRINGS = [0, 1, 2, 3, 4, 5].map((week) => ({
  id: `firing-${week}`,
  routineId: IDS.routine,
  status: "started",
  receivedAt: new Date(Date.UTC(2026, 10, 30 - 7 * week, 9)).toISOString(),
  run: { id: `run-digest-${week}`, status: week === 1 ? "failed" : "finished" },
}));

export const SOURCE = {
  id: IDS.source,
  workspaceId: WORKSPACE_ID,
  kind: "postgres",
  name: "Prod database",
  teamId: "team-mkt",
  schemas: ["public"],
  enforcement: "checker",
  status: "ready",
  tables: 14,
  createdBy: { userId: "user-sam", name: "Sam Taylor" },
  checkedAt: new Date(NOW.getTime() - 60_000).toISOString(),
} as unknown as Source;

const CONTACTS: SchemaTable = {
  schema: "public",
  name: "contacts",
  kind: "table",
  rows: 1284,
  columns: ["name", "email", "last_emailed"].map((name, index) => ({ name, type: index === 2 ? "date" : "text", nullable: false, primaryKey: false, access: "visible" as const })),
};

const RULES = { reads: "allowed", changes: { ability: "change", label: "changes", rule: "ask" }, readOnly: false } as const;

export const ACCOUNT = {
  id: IDS.account,
  kind: "account",
  provider: "imap",
  providerName: "Email",
  name: "hello@acme.example",
  handle: "hello@acme.example",
  status: "connected",
  rules: { reads: "allowed", changes: { ability: "send", label: "sending", rule: "ask" }, readOnly: false },
  createdBy: { userId: "user-alex", name: "Alex Morgan" },
  connectedAt: "2026-11-20T09:00:00.000Z",
} as unknown as Account;

/** Each kind's link, absolute, as the API's tools give it. */
export function itemUrls(origin: string): Record<string, string> {
  const url = (target: Parameters<typeof urlIn>[1]) => urlIn(SLUG, target, origin);
  return {
    task: url(at.task({ id: TASK.id!, title: TASK.title })),
    project: url(at.project(PROJECT)),
    design: url(at.file({ id: IDS.socialPosts, name: "Social posts" })),
    cad: url(at.file({ id: IDS.sensor, name: "Acme sensor" })),
    image: url(at.file({ id: IDS.heroFront, name: "hero-front.png" })),
    file: url(at.file({ id: IDS.launchPlan, name: "Launch plan.md" })),
    folder: url(at.file({ id: IDS.campaigns, name: "campaigns" })),
    chat: url(at.chat(CHAT)),
    routine: url(at.routine(ROUTINE)),
    plugin: url(at.database(SOURCE)),
    account: url(at.pluginAccount(ACCOUNT)),
    table: url(at.table(SOURCE, "public.contacts")),
    ...Object.fromEntries(TASKS.map((sample) => [sample.id!, url(at.task({ id: sample.id!, title: sample.title }))])),
    forbidden: url(at.task({ id: "FIN-4", title: "Budget" })),
    missing: url(at.task({ id: "MKT-404", title: "Gone" })),
    missingFile: url(at.file({ id: id(9, 9), name: "Old notes.md" })),
  };
}

/** A file's text, as the storage service answers it, where the file queries read it (features/files/content.ts). */
function seedText(client: QueryClient, nodeId: string, text: string): void {
  client.setQueryData(["files", WORKSPACE_ID, nodeId, "text", 1], { text, version: 1, mediaType: "text/plain", contentHash: null });
}

const LAUNCH_PLAN = [
  "# Spring launch plan",
  "",
  "Launch week runs Mar 30 to Apr 3. Alex owns the announcement, Sam the partner emails, Dana the hero video.",
  "",
  "## Press list",
  "",
  "Moved to its own section below.",
].join("\n");

/** Puts the samples where the records' queries read them. */
export function seedItems(client: QueryClient): void {
  client.setQueryData(queryKeys.teams(WORKSPACE_ID), TEAMS);
  client.setQueryData(taskKeys.detail(WORKSPACE_ID, TASK.id!), TASK);
  client.setQueryData(taskKeys.projects(WORKSPACE_ID), [PROJECT]);
  client.setQueryData(queryKeys.chat(CHAT.id), CHAT);
  client.setQueryData(routineKeys.detail(WORKSPACE_ID, ROUTINE.id), ROUTINE);
  client.setQueryData(sourceKeys.all(WORKSPACE_ID), [SOURCE]);
  client.setQueryData(pluginKeys.account(ACCOUNT.id), ACCOUNT);
  for (const sample of TASKS) client.setQueryData(taskKeys.detail(WORKSPACE_ID, sample.id!), sample);
  for (const [taskId, items] of Object.entries(ACTIVITY)) client.setQueryData(taskKeys.activity(WORKSPACE_ID, taskId), items);
  client.setQueryData(taskKeys.list(WORKSPACE_ID, { projectId: PROJECT.id }), PROJECT_TASKS);
  client.setQueryData(chatKeys.chatMembers(CHAT.id), {
    creator: { userId: "user-alex", name: "Alex Morgan", image: null },
    members: [SAM, { userId: "user-dana", name: "Dana Brooks" }].map((person) => ({ userId: person.userId, name: person.name, image: null, access: "edit", addedBy: null, addedAt: CHAT.createdAt })),
  });
  client.setQueryData(chatKeys.messagePages(CHAT.id), {
    pages: [
      [
        { id: "message-1", chatId: CHAT.id, role: "user", content: "Where are we on renewals?", attachments: [], author: { userId: "user-sam", name: "Sam Taylor", agent: null }, createdAt: CHAT.createdAt },
        { id: "message-2", chatId: CHAT.id, role: "user", content: "Acme signed. Can someone draft the renewal note for the other two?", attachments: [], author: { userId: "user-dana", name: "Dana Brooks", agent: null }, createdAt: CHAT.updatedAt },
      ],
    ],
    pageParams: [null],
  });
  client.setQueryData(routineKeys.firings(WORKSPACE_ID, ROUTINE.id), FIRINGS);
  client.setQueryData(sourceKeys.schema(SOURCE.id), { audience: { id: "audience-1", name: "Everyone" }, tables: [CONTACTS] });
  client.setQueryData(sourceKeys.rows(SOURCE.id, browseSql(CONTACTS, { page: 0, schemas: SOURCE.schemas, enforcement: SOURCE.enforcement })), {
    columns: CONTACTS.columns.map((column) => ({ name: column.name, type: column.type, masked: false })),
    rows: [
      ["Alex Morgan", "alex@acme.example", "2026-08-14"],
      ["Sam Taylor", "sam@acme.example", "2026-08-02"],
      ["Dana Brooks", "dana@acme.example", "2026-07-28"],
    ],
    rowCount: 3,
    truncated: false,
    audience: { id: "audience-1", name: "Everyone" },
    elapsedMs: 12,
  });
  client.setQueryData(pluginKeys.list(WORKSPACE_ID), [{ kind: "database", id: SOURCE.id, rules: RULES }]);
  seedText(client, IDS.launchPlan, LAUNCH_PLAN);
  seedText(client, IDS.sensorManifest, JSON.stringify({ format: 1, order: [], bindings: {}, kind: "cad", units: "mm" }));
}

/** An item the person can't see, or that isn't there: its query answered 404. */
export function seedMissingTask(client: QueryClient, taskId: string): void {
  const query = client.getQueryCache().build(client, { queryKey: taskKeys.detail(WORKSPACE_ID, taskId) });
  query.setState({ ...query.state, status: "error", error: new Error(`Task ${taskId} not found.`), fetchStatus: "idle" });
}

/** A record the API says exists and the person may not see: its query answered 403. */
export function seedForbiddenTask(client: QueryClient, taskId: string): void {
  const query = client.getQueryCache().build(client, { queryKey: taskKeys.detail(WORKSPACE_ID, taskId) });
  query.setState({ ...query.state, status: "error", error: new ApiError("api", 403, "forbidden", "Join the Finance team to work on its tasks."), fetchStatus: "idle" });
}
