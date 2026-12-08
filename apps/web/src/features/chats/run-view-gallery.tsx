import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { useEffect, useMemo, useState, type ReactNode } from "react";
import { Button } from "@otterflo/ui/components/button";
import { cn } from "@otterflo/ui/lib/utils";
import { queryKeys } from "@/lib/api/queries";
import { ActiveWorkspaceContext, type ActiveWorkspace } from "@/lib/api/use-workspace";
import { at as link, urlIn } from "@/lib/links";
import type { StorageNode } from "@/lib/storage/types";
import { emptyTree, loadTree } from "@/lib/tree/tree-state";
import { settingsKeys } from "@/features/settings/api";
import { taskKeys } from "@/features/tasks/queries";
import type { Task } from "@/features/tasks/types";
import { ThemePanel, type GalleryTheme } from "@/routes/dev/gallery-kit";
import { openingHref } from "@/shell/open-item";
import { type ChatItems, ChatItemsContext } from "./item-cards/item-context";
import { applyRunEvents, emptyRunState, withRun, type RunState } from "./run-state";
import { parseRunEvent, type Run, type RunEvent } from "./run-types";
import { RunView } from "./run-view";
import { WorkLineView } from "./work-line";
import { runPieces } from "./work-lines";

/*
 * Development only (`/dev/run-view`, registered only in dev builds): the approved chat flow's run,
 * replayed through the real RunView from made-up events, from send to Keep: thinking, the plan,
 * the work line while it works, ten links read at once, an approval standing alone then folding in,
 * the answer, and the folded line with what changed. `?at=27` shows the run 27 seconds in, still;
 * `?theme=light` or `?theme=dark` shows one panel, for screenshots. Acme's made-up workspace;
 * nothing here reaches the API, and clicks only say where they would go.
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
  ];
  return loadTree(emptyTree, { full: true, nodes, removed: [], cursor: "1" });
}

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
  ]);
  client.setQueryData(taskKeys.detail(WORKSPACE_ID, "MKT-1"), TASK);
  client.setQueryData(settingsKeys.agents(WORKSPACE_ID), []);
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

function Panel({ state, theme, opened }: { state: RunState; theme: GalleryTheme; opened: RunState | null }) {
  const first = opened ? runPieces(opened).find((piece) => piece.kind === "work") : undefined;
  return (
    <ThemePanel theme={theme}>
      <div className="flex flex-col gap-3" data-shot={`run-view-${theme}`}>
        <div className="self-end rounded-xl bg-muted px-3.5 py-2 text-sm text-foreground">Can you start on the social media task?</div>
        <RunView
          runId={state.runId}
          state={state}
          replies={[]}
          fallbackAgent={{ id: "otterflo", name: "Otterflo" }}
          workspaceId={WORKSPACE_ID}
          viewerId={ALEX.userId}
          live={false}
          denyingId={null}
          onDenyingChange={() => {}}
          openPath={() => {}}
        />
        {first?.kind === "work" && opened ? (
          <div className="mt-4 flex flex-col gap-2 border-t border-border pt-4" data-shot={`run-view-opened-${theme}`}>
            <span className="text-xs text-muted-foreground">The folded line, opened on every step</span>
            <WorkLineView line={first.line} run={opened} viewerId={ALEX.userId} defaultOpen />
          </div>
        ) : null}
      </div>
    </ThemePanel>
  );
}

function Provide({ children, onGo }: { children: ReactNode; onGo: (path: string) => void }) {
  const items = useMemo<ChatItems>(
    () => ({ workspaceId: WORKSPACE_ID, place: { origin: ORIGIN, slug: SLUG }, chatId: null, open: (opening) => onGo(openingHref(SLUG, opening)), tree: galleryTree() }),
    [onGo],
  );
  return <ChatItemsContext value={items}>{children}</ChatItemsContext>;
}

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
                  <Panel key={theme} theme={theme} state={state} opened={done} />
                ))}
              </div>
              <p className="text-xs text-muted-foreground">{opened ? `Last click opens ${opened}` : "Click a file or a task: this line says where it opens."}</p>
            </div>
          </div>
        </Provide>
      </ActiveWorkspaceContext>
    </QueryClientProvider>
  );
}
