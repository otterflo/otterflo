import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { useEffect, useMemo, useState, type ReactNode } from "react";
import { Button } from "@otterflo/ui/components/button";
import { cn } from "@otterflo/ui/lib/utils";
import { queryKeys } from "@/lib/api/queries";
import { ActiveWorkspaceContext, type ActiveWorkspace } from "@/lib/api/use-workspace";
import { at as link, urlIn } from "@/lib/links";
import type { StorageNode, Version } from "@/lib/storage/types";
import { emptyTree, loadTree } from "@/lib/tree/tree-state";
import { settingsKeys } from "@/features/settings/api";
import { cloudKeys } from "@/features/cloud/api";
import type { CloudLink } from "@/features/cloud/types";
import { pluginKeys } from "@/features/plugins/api";
import type { PluginCatalog } from "@/features/plugins/types";
import { taskKeys } from "@/features/tasks/queries";
import type { ReviewFile } from "@/features/runs/to-review";
import type { Project, Task } from "@/features/tasks/types";
import { ThemePanel, type GalleryTheme } from "@/routes/dev/gallery-kit";
import { openingHref } from "@/shell/open-item";
import type { Message, MessageRating } from "@/lib/api/types";
import { AnswerRatingContext } from "./answer-actions";
import { type ChatItems, ChatItemsContext } from "./item-cards/item-context";
import { applyRunEvents, emptyRunState, withRun, type RunState } from "./run-state";
import { parseRunEvent, type Run, type RunEvent } from "./run-types";
import { RunView } from "./run-view";
import { ChatMarkdown } from "./chat-markdown";
import { FileReviewCardView } from "./file-review";
import { WorkLineView } from "./work-line";
import { runPieces } from "./work-lines";

/*
 * Development only (`/dev/run-view`, registered only in dev builds): the approved chat flow's run,
 * replayed through the real RunView from made-up events, from send to Keep: thinking, the plan,
 * the work line while it works, ten links read at once, an approval standing alone then folding in,
 * the answer, and the folded line with what changed: View changes at its right, the review card
 * under the answer, and the row under the answer (Copy, the thumbs, ··· and what it used), also on
 * a second run like First Light's "Conversation" board. Then the review card for each kind of thing
 * (a page, a sheet, a design, a task the run made) and a project's card, as the split views draw
 * them (First Light, "Home · Split views"). `?at=27` shows the run 27 seconds in, still;
 * `?theme=light` or `?theme=dark` shows one panel, for screenshots. Acme's and Hearth & Co.'s made-up
 * workspace; nothing here reaches the API (the versions the cards read are in the gallery's cache),
 * and clicks only say where they would go.
 */

const ALEX = { userId: "u-alex", name: "Alex Morgan" };
const SLUG = "acme";
const WORKSPACE_ID = "ws-gallery";
const ORIGIN = globalThis.location?.origin ?? "http://localhost";
/** One second of the page is this many of the run's: the replay takes about 25 seconds. */
const SPEED = 3;
/** The run's length, in its own seconds. */
const END = 72;

const ACTIVE: ActiveWorkspace = {
  me: { user: { id: ALEX.userId, name: ALEX.name, email: "alex@acme.example", image: null }, workspaces: [], activeWorkspaceId: WORKSPACE_ID },
  workspace: { id: WORKSPACE_ID, name: "Acme", slug: SLUG, role: "member" },
};

const id = (n: number) => `70000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const TASK_PATH = "/Marketing/Tasks/MKT-1 Find 10 social media videos for marketing inspiration.md";
const BRAND = "/Marketing/brand.md";
const TABLE = "/Marketing/campaigns/social-video-inspiration.md";
const HC = "/Hearth & Co.";
const DROP = `${HC}/Holiday drop`;
const BRIEF = `${DROP}/Launch brief.md`;
const INVENTORY = `${DROP}/Inventory.csv`;
const GUIDE = `${DROP}/Gift guide`;
const POST = `${GUIDE}/artboards/Launch post.html`;
const CUTOFF = `${HC}/Tasks/HC-32 Shipping cutoff.md`;

/** Acme's Marketing folder: the task, the brand voice and the campaign table. */
function galleryTree() {
  const node = (nodeId: string, parentId: string | null, kind: "file" | "folder", path: string): StorageNode => ({
    id: nodeId,
    parentId,
    rootId: id(1),
    kind,
    name: path.split("/").pop()!,
    path,
    updatedAt: "2026-12-03T09:00:00.000Z",
    updatedBy: { userId: ALEX.userId, name: ALEX.name, agent: null },
    ...(kind === "file" ? { size: 1200, version: 3, mediaType: "text/markdown" } : {}),
  });
  const nodes = [
    node(id(1), null, "folder", "/Marketing"),
    node(id(2), id(1), "folder", "/Marketing/Tasks"),
    node(id(3), id(2), "file", TASK_PATH),
    node(id(4), id(1), "file", BRAND),
    node(id(5), id(1), "folder", "/Marketing/campaigns"),
    node(id(6), id(5), "file", TABLE),
    // Hearth & Co.'s Holiday drop, for the review cards of each kind.
    { ...node(id(20), null, "folder", HC), rootId: id(20) },
    { ...node(id(21), id(20), "folder", DROP), rootId: id(20) },
    { ...node(id(22), id(21), "file", `${DROP}/project.md`), rootId: id(20) },
    { ...node(id(23), id(21), "file", BRIEF), rootId: id(20) },
    { ...node(id(24), id(21), "file", INVENTORY), rootId: id(20), mediaType: "text/csv" },
    { ...node(id(25), id(21), "folder", GUIDE), rootId: id(20) },
    { ...node(id(26), id(25), "file", `${GUIDE}/design.json`), rootId: id(20), mediaType: "application/json" },
    { ...node(id(27), id(25), "folder", `${GUIDE}/artboards`), rootId: id(20) },
    { ...node(id(28), id(27), "file", POST), rootId: id(20), mediaType: "text/html" },
    { ...node(id(29), id(20), "folder", `${HC}/Tasks`), rootId: id(20) },
    { ...node(id(30), id(29), "file", CUTOFF), rootId: id(20) },
  ];
  return loadTree(emptyTree, { full: true, nodes, removed: [], cursor: "1" });
}

const OTTERFLO = { id: "otterflo", name: "Otterflo" };

/** A file an agent changed for Alex, as To review has it while it waits for Alex's Keep. */
function waiting(nodeId: string, version: number, runId: string): ReviewFile {
  const node = galleryTree().nodes.get(nodeId)!;
  return { nodeId, node, name: node.name, path: node.path, version, reviewed: null, agent: OTTERFLO, runId, device: null, updatedAt: node.updatedAt };
}

/** The table the run saved: the folded line's View changes and the card under the answer. */
const REVIEW_FILE = waiting(id(6), 4, "run-gallery");

/** One of each kind, each in a card of its own, as the split views show them. */
const KINDS: Array<{ label: string; file: ReviewFile }> = [
  { label: "A page: its changed passages, and the heading above the first", file: waiting(id(23), 3, "run-hc") },
  { label: "A sheet: its changed cells, and their column (by its header)", file: waiting(id(24), 6, "run-hc") },
  { label: "A design: its changed layer", file: waiting(id(28), 2, "run-hc") },
  { label: "A task the run made: its status, its title and its key", file: waiting(id(30), 1, "run-hc") },
];

/**
 * Each file's versions and what they hold, where the review card reads them (features/files/
 * content.ts): the person's version, then the agent's. A task the agent made has only its own.
 */
const VERSIONS: Array<{ nodeId: string; kind: "text" | "sheet"; before: number | null; after: number; texts: [string | string[][] | null, string | string[][]] }> = [
  {
    nodeId: id(6),
    kind: "text",
    before: 3,
    after: 4,
    texts: [
      "# Social video inspiration\n\nTen short launch videos, in the voice of brand.md.\n\n## Videos\n\n| # | Title | Brand | Platform | Link |\n|---|---|---|---|---|\n",
      "# Social video inspiration\n\nTen short launch videos, in the voice of brand.md.\n\n## Videos\n\n| # | Title | Brand | Platform | Link |\n|---|---|---|---|---|\n| 1 | Spring launch | Acme | LinkedIn | linkedin.com/posts/acme-launch |\n| 2 | Teaser | Acme | YouTube | youtube.com/watch?v=acme1 |\n",
    ],
  },
  {
    nodeId: id(23),
    kind: "text",
    before: 2,
    after: 3,
    texts: [
      "# Launch brief\n\nA holiday collection of stoneware and linen for long dinners at home.\n\n## The collection\n\nLead with the dinner set in Oat.\n\n## Shipping deadline\n\nOrder by December 19 for delivery by Christmas Eve.\n",
      "# Launch brief\n\nA holiday collection of stoneware and linen for long dinners at home.\n\n## The collection\n\nLead with the dinner set in Oat.\n\n## Shipping deadline\n\nOrder by December 17 for delivery by Christmas Eve with standard shipping in the U.S.\n",
    ],
  },
  {
    nodeId: id(24),
    kind: "sheet",
    before: 5,
    after: 6,
    texts: [
      [["SKU", "Item", "Finish", "On hand", "Reorder"], ["DN-01", "Dinner plate", "Oat", "16", "0"], ["PA-02", "Pasta bowl", "Moss", "24", "0"], ["SR-03", "Serving platter", "Ink", "28", "0"]],
      [["SKU", "Item", "Finish", "On hand", "Reorder"], ["DN-01", "Dinner plate", "Oat", "16", "24"], ["PA-02", "Pasta bowl", "Moss", "24", "16"], ["SR-03", "Serving platter", "Ink", "28", "12"]],
    ],
  },
  {
    nodeId: id(28),
    kind: "text",
    before: 1,
    after: 2,
    texts: [artboard("Long dinners at home"), artboard("Home for the holidays")],
  },
  { nodeId: id(30), kind: "text", before: null, after: 1, texts: [null, "---\nstatus: todo\nassignee: Sam Taylor\n---\n\nCheck that orders placed by December 17 arrive by Christmas Eve.\n"] },
];

/** The gift guide's launch post, with its headline. */
function artboard(headline: string): string {
  return [
    '<div data-artboard data-oid="ab000001" data-name="Launch post" data-x="0" data-y="0" style="width: 1080px; height: 675px">',
    '  <p data-oid="tx0001" data-name="Brand" style="font-size: 24px">Hearth &amp; Co.</p>',
    `  <h1 data-oid="tx0002" data-name="Headline" style="font-size: 104px">${headline}</h1>`,
    '  <p data-oid="tx0003" data-name="Footer" style="font-size: 20px">The winter collection · December 15</p>',
    "</div>",
    "",
  ].join("\n");
}

function seedVersions(client: QueryClient) {
  const by = (agent: boolean) => ({ userId: ALEX.userId, name: ALEX.name, agent: agent ? OTTERFLO : null, runId: agent ? "run-gallery" : null });
  const version = (nodeId: string, number: number, agent: boolean): Version => ({
    nodeId,
    version: number,
    size: 1200,
    contentHash: "a".repeat(64),
    createdAt: "2026-12-03T10:00:00.000Z",
    createdBy: by(agent),
  });
  for (const entry of VERSIONS) {
    const list = [version(entry.nodeId, entry.after, true), ...(entry.before === null ? [] : [version(entry.nodeId, entry.before, false)])];
    client.setQueryData(["files", WORKSPACE_ID, entry.nodeId, "versions", entry.after], list);
    const versions: Array<[number | null, string | string[][] | null]> = [
      [entry.before, entry.texts[0]],
      [entry.after, entry.texts[1]],
    ];
    for (const [at, content] of versions) {
      if (at === null || content === null) continue;
      if (entry.kind === "sheet") client.setQueryData(["files", WORKSPACE_ID, entry.nodeId, "sheet", at], content);
      else client.setQueryData(["files", WORKSPACE_ID, entry.nodeId, "text", at], { text: content, version: at, mediaType: null, contentHash: null });
    }
  }
}

const CUTOFF_TASK: Task = {
  id: "HC-32",
  title: "Shipping cutoff",
  status: "todo",
  priority: "high",
  assignee: { type: "user", id: "u-sam", name: "Sam Taylor" },
  labels: [],
  due: "2026-12-14",
  rank: "a0",
  teamId: "team-hc",
  projectId: id(31),
  path: CUTOFF,
  updatedAt: "2026-12-03T10:01:00.000Z",
  error: null,
  nodeId: id(30),
  running: null,
  lastRun: null,
  description: "Check that orders placed by December 17 arrive by Christmas Eve.",
  version: 1,
  startedBy: null,
  createdAt: "2026-12-03T10:01:00.000Z",
  createdBy: { userId: ALEX.userId, name: ALEX.name, agent: OTTERFLO },
  updatedBy: { userId: ALEX.userId, name: ALEX.name, agent: OTTERFLO },
};

const HOLIDAY_DROP: Project = {
  id: id(31),
  teamId: "team-hc",
  name: "Holiday drop",
  status: "in_progress",
  lead: { type: "user", id: ALEX.userId, name: ALEX.name },
  targetDate: "2026-12-15",
  path: DROP,
  nodeId: id(21),
  progress: { done: 8, total: 12 },
  error: null,
};

const TASK: Task = {
  id: "MKT-1",
  title: "Find 10 social media videos for marketing inspiration",
  status: "in_review",
  priority: "high",
  assignee: { type: "user", id: ALEX.userId, name: ALEX.name },
  labels: [],
  due: "2026-12-05",
  rank: "a0",
  teamId: "team-mkt",
  projectId: null,
  path: TASK_PATH,
  updatedAt: "2026-12-03T10:01:00.000Z",
  error: null,
  nodeId: id(3),
  running: null,
  lastRun: null,
  description: "Ten short launch videos, any platform, in the voice of brand.md.",
  version: 4,
  startedBy: null,
  createdAt: "2026-12-01T09:00:00.000Z",
  createdBy: { userId: ALEX.userId, name: ALEX.name, agent: null },
  updatedBy: { userId: ALEX.userId, name: ALEX.name, agent: null },
};

function galleryClient(): QueryClient {
  const client = new QueryClient({ defaultOptions: { queries: { staleTime: Infinity, retry: false } } });
  client.setQueryData(queryKeys.teams(WORKSPACE_ID), [
    { id: "team-mkt", name: "Marketing", key: "MKT", color: "indigo", icon: "megaphone", rootId: id(1), isGeneral: false, memberCount: 3, isMember: true },
    { id: "team-hc", name: "Hearth & Co.", key: "HC", color: "red", icon: "heart", rootId: id(20), isGeneral: false, memberCount: 4, isMember: true },
  ]);
  client.setQueryData(taskKeys.detail(WORKSPACE_ID, "MKT-1"), TASK);
  client.setQueryData(taskKeys.detail(WORKSPACE_ID, "HC-32"), CUTOFF_TASK);
  client.setQueryData(taskKeys.projects(WORKSPACE_ID), [HOLIDAY_DROP]);
  client.setQueryData(settingsKeys.agents(WORKSPACE_ID), []);
  seedVersions(client);
  // The plugins' names in the sources list, and hosted Otterflo's Report a problem in ···.
  client.setQueryData<PluginCatalog>(pluginKeys.catalog(WORKSPACE_ID), {
    cloud: { mode: "hosted", ready: true, canLink: false },
    entries: [
      { kind: "account", provider: "shopify", name: "Shopify", group: "commerce", via: "cloud", available: true, reason: null, authMethods: ["oauth"], connected: 1 },
      { kind: "account", provider: "gmail", name: "Gmail", group: "email", via: "cloud", available: true, reason: null, authMethods: ["oauth"], connected: 1 },
    ],
  });
  client.setQueryData(cloudKeys.link, { mode: "hosted" } as CloudLink);
  return client;
}

// The run, as its events --------------------------------------------------------------------------

const PLAN = ["Find the task and its table", "Read the brand voice", "Find 10 videos and check each link", "Fill the table and move the task to review"];
const plan = (done: number): Record<string, unknown> => ({
  entries: PLAN.map((content, index) => ({ content, status: index < done ? "completed" : index === done ? "in_progress" : "pending" })),
});
const QUERIES = ["B2B product launch videos LinkedIn 2026", "SaaS launch video YouTube", "short product teaser TikTok"];
const VIDEOS = [
  "https://www.linkedin.com/posts/acme-launch",
  "https://www.youtube.com/watch?v=acme1",
  "https://x.com/acme/status/1",
  "https://www.tiktok.com/@acme/video/1",
  "https://www.youtube.com/watch?v=acme2",
  "https://www.linkedin.com/posts/acme-teaser",
  "https://www.youtube.com/watch?v=acme3",
  "https://x.com/acme/status/2",
  "https://www.tiktok.com/@acme/video/2",
  "https://www.linkedin.com/posts/acme-demo",
];
const tableUrl = urlIn(SLUG, link.file({ id: id(6), name: "social-video-inspiration.md" }), ORIGIN);
const taskUrl = urlIn(SLUG, link.task({ id: TASK.id!, title: TASK.title }), ORIGIN);
const ANSWER = [
  `Done. I filled the table in [social-video-inspiration.md](${tableUrl}) with 10 videos: `,
  "3 from LinkedIn, 3 from YouTube, 2 from X and 2 from TikTok, each with a link I checked. ",
  "One link was dead, so I swapped in a recent launch video from the same brand. ",
  `I moved [MKT-1](${taskUrl}) to In review.\n\n`,
  `[MKT-1 Find 10 social media videos for marketing inspiration](${taskUrl})`,
];

const step = (stepId: string, name: string, server: string, title: string, extra: Record<string, unknown> = {}) => ["step.started", { stepId, tool: { name, server }, title, ...extra }] as const;
const ok = (stepId: string, summary = "Done") => ["step.finished", { stepId, status: "ok", summary }] as const;

/** The run's events, each at a second of the run. */
const SCRIPT: Array<[number, string, Record<string, unknown>]> = [
  [3, "thought.delta", { text: "MKT-1 wants 10 videos in its table, in the voice of brand.md. " }],
  [5.5, "thought.delta", { text: "Read both, search LinkedIn, YouTube, X and TikTok, check every link, then fill the table." }],
  [6.5, "plan.updated", plan(0)],
  [7, ...step("s1", "search", "otterflo", 'Search "social media"', { input: { query: "social media" } })],
  [9, ...ok("s1", "4 results")],
  [9.5, ...step("s2", "get_task", "otterflo", "Get task", { input: { id: "MKT-1" }, paths: [TASK_PATH] })],
  [11.5, ...ok("s2")],
  [11.6, "plan.updated", plan(1)],
  [12, ...step("s3", "read", "sandbox", "Read Marketing/brand.md", { input: { file_path: "/home/user/work/Marketing/brand.md" }, paths: [BRAND] })],
  [13, ...step("s4", "read", "sandbox", "Read Marketing/campaigns/social-video-inspiration.md", { input: { file_path: `/home/user/work${TABLE}` }, paths: [TABLE] })],
  [14, ...ok("s3")],
  [15, ...ok("s4")],
  [15.1, "plan.updated", plan(2)],
  ...QUERIES.flatMap((query, index): Array<[number, string, Record<string, unknown>]> => [
    [16 + index * 2, ...step(`q${index}`, "websearch", "sandbox", `Search the web for "${query}"`, { input: { query } })],
    [17.5 + index * 2, ...ok(`q${index}`)],
  ]),
  ...VIDEOS.map((url, index): [number, string, Record<string, unknown>] => [22.5, ...step(`v${index}`, "webfetch", "sandbox", `Fetch ${new URL(url).hostname}`, { input: { url } })]),
  ...VIDEOS.map((_, index): [number, string, Record<string, unknown>] => [24 + index * 1.2, ...ok(`v${index}`)]),
  [36, "plan.updated", plan(3)],
  [37, ...step("s5", "write_file", "otterflo", `Save ${TABLE}`, { input: { path: TABLE }, paths: [TABLE] })],
  [
    37.2,
    "approval.requested",
    {
      approval: {
        id: "ap-1",
        runId: "run-gallery",
        tool: "write_file",
        title: "Save social-video-inspiration.md",
        details: `Otterflo wants to save ${TABLE}.`,
        input: { path: TABLE, content: "| # | Title | Brand | Platform | Link |\n|---|---|---|---|---|\n| 1 | Spring launch | Acme | LinkedIn | linkedin.com/posts/acme-launch |\n| 2 | Teaser | Acme | YouTube | youtube.com/watch?v=acme1 |" },
        requestedFor: ALEX,
        createdAt: "2026-12-03T10:00:37.000Z",
        status: "pending",
      },
    },
  ],
  [42, "approval.resolved", { approvalId: "ap-1", status: "allowed", decision: "allow_once", by: ALEX }],
  [42.5, ...ok("s5", "Saved version 4")],
  [43.5, ...step("s6", "update_task", "otterflo", "Update task", { input: { id: "MKT-1", status: "in_review" }, paths: [TASK_PATH] })],
  [45, ...ok("s6")],
  [45.1, "plan.updated", plan(4)],
  ...ANSWER.map((text, index): [number, string, Record<string, unknown>] => [47 + index * 3, "message.delta", { text }]),
  [62, "message.completed", { messageId: "m-1", text: ANSWER.join("") }],
  [72, "run.finished", { status: "finished", summary: null, usage: { inputTokens: 48_200, outputTokens: 3_900, costCents: 6 }, changedFiles: [TABLE], conflicts: [] }],
];

/** The run's answer as the chat saved it: the thumbs rate it. */
const galleryReply = (id: string, runId: string, content: string, myRating: MessageRating | null = null): Message => ({
  id,
  chatId: "chat-gallery",
  role: "assistant",
  content,
  attachments: [],
  author: { userId: ALEX.userId, name: ALEX.name, agent: { id: "otterflo", name: "Otterflo" } } as Message["author"],
  runId,
  createdAt: "2026-12-03T10:01:02.000Z",
  source: "post",
  myRating,
});
const REPLIES = [galleryReply("m-1", "run-gallery", ANSWER.join(""))];

// The answer's row, as on First Light's "Conversation" board: Hearth & Co.'s holiday shop, after
// Shopify and Gmail ("2 sources ›"), rated Good answer.
const SHOP_ANSWER = [
  "The shop is ready. **One thing needs your review** before the email goes out.",
  "All three colors are in stock. The email still promises delivery by December 24 for orders placed through December 19. The warehouse needs those orders by December 17.",
  "I moved the cutoff up two days in the launch brief. Once you approve the date, we can update the email to match.",
].join("\n\n");
const SHOP_REPLIES = [galleryReply("m-shop", "run-shop", SHOP_ANSWER, "up")];

function shopState(origin: number): RunState {
  const run: Run = { ...galleryRun(origin, true), id: "run-shop", changedFiles: [], finishedAt: new Date(origin + 42_000).toISOString() };
  const raw: Array<[string, Record<string, unknown>]> = [
    ["run.started", { run }],
    ["step.started", { stepId: "p1", tool: { name: "run_plugin_api", server: "otterflo" }, title: "Run shopify.products.list", input: { api: "shopify.products.list" } }],
    ["step.finished", { stepId: "p1", status: "ok", summary: "3 products" }],
    ["step.started", { stepId: "p2", tool: { name: "run_plugin_api", server: "otterflo" }, title: "Run gmail.drafts.get", input: { api: "gmail.drafts.get" } }],
    ["step.finished", { stepId: "p2", status: "ok", summary: "1 draft" }],
    ["message.completed", { messageId: "m-shop", text: SHOP_ANSWER }],
    ["run.finished", { status: "finished", summary: null, usage: { inputTokens: 21_400, outputTokens: 1_200, costCents: 3 }, changedFiles: [], conflicts: [] }],
  ];
  const events = raw
    .map(([type, data], index) => parseRunEvent(type, { seq: index + 1, at: new Date(origin + index * 1000).toISOString(), ...data }))
    .filter((event): event is RunEvent => event !== null);
  return withRun(applyRunEvents({ ...emptyRunState(run.id), run, status: "running" }, events), run);
}

function galleryRun(origin: number, finished: boolean): Run {
  return {
    id: "run-gallery",
    workspaceId: WORKSPACE_ID,
    kind: "chat",
    chatId: "chat-gallery",
    taskId: null,
    agent: { id: "otterflo", name: "Otterflo", harness: "otterflo" },
    model: { provider: "anthropic", id: "claude-sonnet-5-5" },
    startedBy: ALEX,
    status: finished ? "finished" : "running",
    mode: "ask_before_changes",
    budget: { maxCostCents: 100, maxMinutes: 10 },
    usage: { inputTokens: 0, outputTokens: 0, costCents: 0 },
    sandbox: null,
    summary: null,
    error: null,
    changedFiles: finished ? [TABLE] : [],
    conflicts: [],
    contentHidden: false,
    createdAt: new Date(origin).toISOString(),
    startedAt: new Date(origin).toISOString(),
    finishedAt: finished ? new Date(origin + END * 1000).toISOString() : null,
  };
}

/** The run `seconds` in: every event up to then, timed from `origin`, and what it has cost so far. */
function stateAt(seconds: number, origin: number): RunState {
  const finished = seconds >= END;
  const run = galleryRun(origin, finished);
  const raw: Array<[number, string, Record<string, unknown>]> = [[0, "run.started", { run }], ...SCRIPT];
  const events = raw
    .filter(([time]) => time <= seconds)
    .map(([time, type, data], index) => parseRunEvent(type, { seq: index + 1, at: new Date(origin + time * 1000).toISOString(), ...data }))
    .filter((event): event is RunEvent => event !== null);
  const state = applyRunEvents({ ...emptyRunState(run.id), run, status: "running" }, events);
  if (finished) return withRun(state, run);
  // The cost so far, as the Running list would say it.
  return { ...state, run: { ...run, usage: { ...run.usage, costCents: Math.round((6 * seconds) / END) } } };
}

/** The moments worth a still, for screenshots: `?at=` each. */
const MOMENTS: Array<{ at: number; label: string }> = [
  { at: 5.8, label: "Thinking" },
  { at: 19, label: "Working" },
  { at: 27, label: "Ten at once" },
  { at: 40, label: "Asking you" },
  { at: END + 3, label: "Done" },
];

// The page --------------------------------------------------------------------------------------

function Panel({ state, theme, opened, shop }: { state: RunState; theme: GalleryTheme; opened: RunState | null; shop: RunState }) {
  const first = opened ? runPieces(opened).find((piece) => piece.kind === "work") : undefined;
  return (
    <ThemePanel theme={theme}>
      <div className="flex flex-col gap-8" data-shot={`run-view-${theme}`}>
        <div className="max-w-[85%] self-end rounded-[14px] bg-subtle px-3.5 py-2 text-reading tracking-[-0.01em] text-foreground">Can you start on the social media task?</div>
        <RunView
          runId={state.runId}
          state={state}
          replies={REPLIES}
          fallbackAgent={{ id: "otterflo", name: "Otterflo" }}
          workspaceId={WORKSPACE_ID}
          viewerId={ALEX.userId}
          live={false}
          denyingId={null}
          onDenyingChange={() => {}}
          openPath={() => {}}
        />
        {opened ? <ReviewKinds theme={theme} /> : null}
        {first?.kind === "work" && opened ? (
          <div className="mt-4 flex flex-col gap-2 border-t border-border pt-4" data-shot={`run-view-opened-${theme}`}>
            <span className="text-xs text-muted-foreground">The folded line, opened on every step</span>
            <WorkLineView line={first.line} run={opened} viewerId={ALEX.userId} defaultOpen />
          </div>
        ) : null}
        <div className="mt-4 flex flex-col gap-8 border-t border-border pt-4" data-shot={`run-view-answer-${theme}`}>
          <span className="text-xs text-muted-foreground">Under the answer: Copy, Good answer (chosen), Bad answer, ··· and what it used (First Light, "Conversation")</span>
          <div className="max-w-[85%] self-end rounded-[14px] bg-subtle px-3.5 py-2 text-reading tracking-[-0.01em] text-foreground">
            What’s left before we open the holiday shop? Update the launch brief, too.
          </div>
          <RunView
            runId={shop.runId}
            state={shop}
            replies={SHOP_REPLIES}
            fallbackAgent={{ id: "otterflo", name: "Otterflo" }}
            workspaceId={WORKSPACE_ID}
            viewerId={ALEX.userId}
            live={false}
            denyingId={null}
            onDenyingChange={() => {}}
            openPath={() => {}}
          />
        </div>
      </div>
    </ThemePanel>
  );
}

/** The review card for each kind of thing, and a project's card (First Light, "Home · Split views"). */
function ReviewKinds({ theme }: { theme: GalleryTheme }) {
  const tree = useMemo(galleryTree, []);
  const projectUrl = urlIn(SLUG, link.project(HOLIDAY_DROP), ORIGIN);
  return (
    <div className="mt-4 flex flex-col gap-5 border-t border-border pt-4" data-shot={`run-view-review-${theme}`}>
      <span className="text-xs text-muted-foreground">What changed, in each card's second line</span>
      {KINDS.map((kind) => (
        <div key={kind.file.nodeId} className="flex flex-col gap-2">
          <span className="text-xs text-muted-foreground">{kind.label}</span>
          <FileReviewCardView files={[kind.file]} tree={tree} onOpen={() => {}} onKeep={() => {}} onRewind={() => {}} />
        </div>
      ))}
      <div className="flex flex-col gap-2">
        <span className="text-xs text-muted-foreground">A project the answer is about: its overview, and its tasks</span>
        <ChatMarkdown text={`[Holiday drop](${projectUrl})`} reading />
      </div>
    </div>
  );
}

function Provide({ children, onGo }: { children: ReactNode; onGo: (path: string) => void }) {
  const items = useMemo<ChatItems>(
    () => ({
      workspaceId: WORKSPACE_ID,
      place: { origin: ORIGIN, slug: SLUG },
      chatId: null,
      open: (opening) => onGo(openingHref(SLUG, opening)),
      tree: galleryTree(),
      review: [REVIEW_FILE],
    }),
    [onGo],
  );
  return <ChatItemsContext value={items}>{children}</ChatItemsContext>;
}

const rateHere = () => Promise.resolve();

export function RunViewGallery() {
  const params = new URLSearchParams(globalThis.location?.search ?? "");
  const still = params.has("at") ? Math.max(0, Number(params.get("at")) || 0) : null;
  const only = params.get("theme");
  const themes: GalleryTheme[] = only === "light" || only === "dark" ? [only] : ["light", "dark"];
  const [client] = useState(galleryClient);
  const [opened, setOpened] = useState<string | null>(null);
  const [seconds, setSeconds] = useState(still ?? 0);
  // Where a play starts from: the run's second, and the page's time then.
  const [play, setPlay] = useState<{ from: number; at: number } | null>(still === null ? { from: 0, at: Date.now() } : null);

  useEffect(() => {
    if (!play) return;
    const timer = setInterval(() => {
      const next = Math.min(play.from + ((Date.now() - play.at) / 1000) * SPEED, END + 3);
      setSeconds(next);
      if (next >= END + 3) setPlay(null);
    }, 100);
    return () => clearInterval(timer);
  }, [play]);

  // The run's clock runs SPEED times the page's: it started `seconds` before now, as its header counts.
  const origin = Date.now() - seconds * 1000;
  const state = stateAt(seconds, origin);
  const done = seconds >= END ? stateAt(END + 3, origin) : null;
  const shop = shopState(Date.now() - 60_000);

  const replay = () => {
    setSeconds(0);
    setPlay({ from: 0, at: Date.now() });
  };
  const show = (at: number) => {
    setPlay(null);
    setSeconds(at);
  };

  return (
    <QueryClientProvider client={client}>
      {/* Ratings stay on the page: nothing here reaches the API. */}
      <AnswerRatingContext value={rateHere}>
      <ActiveWorkspaceContext value={ACTIVE}>
        <Provide onGo={setOpened}>
          <div className={cn("min-h-svh px-8 py-8", themes.length > 1 ? "bg-muted/40" : [themes[0], "bg-muted text-foreground"])}>
            <div className={cn("mx-auto flex flex-col gap-4", themes.length > 1 ? "max-w-[1240px]" : "max-w-[680px]")}>
              <div className="flex flex-wrap items-center gap-2">
                <h1 className="mr-2 text-lg font-semibold">A run, from send to Keep</h1>
                <Button size="sm" onClick={replay}>
                  Replay
                </Button>
                {MOMENTS.map((moment) => (
                  <Button key={moment.label} size="sm" variant="outline" onClick={() => show(moment.at)}>
                    {moment.label}
                  </Button>
                ))}
                <span className="text-xs text-muted-foreground tabular-nums">{Math.min(seconds, END).toFixed(0)} s into the run</span>
              </div>
              <div className={cn("grid gap-4", themes.length > 1 && "grid-cols-2")}>
                {themes.map((theme) => (
                  <Panel key={theme} theme={theme} state={state} opened={done} shop={shop} />
                ))}
              </div>
              <p className="text-xs text-muted-foreground">{opened ? `Last click opens ${opened}` : "Click a file or a task: this line says where it opens."}</p>
            </div>
          </div>
        </Provide>
      </ActiveWorkspaceContext>
      </AnswerRatingContext>
    </QueryClientProvider>
  );
}
