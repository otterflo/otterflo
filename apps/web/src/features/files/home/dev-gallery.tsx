import { QueryClient, QueryClientProvider, useQueryClient } from "@tanstack/react-query";
import { useState, type ReactNode } from "react";
import { cn } from "@otterflo/ui/lib/utils";
import { githubKeys } from "@/features/github/api";
import type { ActiveRunEntry } from "@/features/runs/api";
import { runningRow } from "@/features/runs/running";
import { TeamspacePluginsSample } from "@/features/home/dev-samples";
import { welcome } from "@/features/home/words";
import { firstDaySample, type FirstDaySample } from "@/features/onboarding/dev-first-day";
import { queryKeys } from "@/lib/api/queries";
import type { Team } from "@/lib/api/types";
import { ActiveWorkspaceContext, type ActiveWorkspace } from "@/lib/api/use-workspace";
import type { StorageClient } from "@/lib/storage/client";
import { emptyTree, loadTree, type TreeNode, type TreeState } from "@/lib/tree/tree-state";
import { WorkspaceRuntimeProvider } from "@/shell/runtime/workspace-runtime";
import { BoardPair, Specimen, ThemePanel, type GalleryTheme } from "@/routes/dev/gallery-kit";
import type { HomeChange, HomeComment, HomeSuggestion } from "./api";
import { workRows } from "./at-work";
import { FilesHomeView } from "./home-page";
import type { HomeRunWithLines, HomeWithRepos, RepoChange } from "./home-query";
import { placesOf } from "./place";
import type { LinkTo } from "./use-home-links";
import { WorkingNowView } from "./working-now";

/*
 * Development only (`/dev/files-home`, registered only in dev builds): Home with made-up files, changes
 * and agents, light and dark: with everything on it, with More detail, each other kind of row, nothing
 * changed, loading, a section that can't be read, somebody's first day, and narrow. The page itself
 * reads the API and the storage service.
 */

/** Monday morning. The last visit was on Friday. */
const NOW = new Date(2026, 11, 28, 9, 0);
const SINCE = new Date(2026, 11, 25, 18, 10).toISOString();
const ago = (minutes: number) => new Date(NOW.getTime() - minutes * 60_000).toISOString();
const HOUR = 60;

const ALEX = { userId: "u-alex", name: "Alex Morgan" };
const RILEY = { userId: "u-riley", name: "Riley Moore" };
const CASEY = { userId: "u-casey", name: "Casey Reed" };
const SAM = { userId: "u-sam", name: "Sam Taylor" };
const DANA = { userId: "u-dana", name: "Dana Brooks" };
const OTTERFLO = { id: "otterflo", name: "Otterflo" };
const CLAUDE = { id: "claude-code", name: "Claude Code" };
type Person = typeof ALEX;
type Agent = typeof OTTERFLO;

const ACTIVE: ActiveWorkspace = {
  me: { user: { id: ALEX.userId, name: ALEX.name, email: "alex@acme.example", image: null }, workspaces: [], activeWorkspaceId: "ws-gallery" },
  workspace: { id: "ws-gallery", name: "Acme", slug: "acme", role: "member" },
};

// The workspace's files ------------------------------------------------------------------------------

const team = (id: string, name: string, color: Team["color"], icon: string, isGeneral = false): Team => ({ id: `t-${id}`, name, key: name.slice(0, 3).toUpperCase(), color, icon, rootId: id, isGeneral, memberCount: 4, isMember: true });
const TEAMS = [team("r-general", "General", "saffron", "home", true), team("r-dev", "Development", "violet", "code"), team("r-mkt", "Marketing", "magenta", "megaphone"), team("r-cs", "Customer Success", "indigo", "people")];
const BY_ROOT: ReadonlyMap<string, Team> = new Map(TEAMS.map((each) => [each.rootId, each]));

const by = (person: Person, agent: Agent | null = null, runId: string | null = null) => ({ ...person, agent, runId });
function folder(id: string, parentId: string | null, name: string, rootId: string): TreeNode {
  return { id, parentId, rootId, kind: "folder", name, path: "", updatedAt: ago(9000), updatedBy: by(ALEX) };
}
function file(id: string, parentId: string, name: string, rootId: string, minutes: number, who = by(CASEY)): TreeNode {
  const mediaType = name.endsWith(".csv") ? "text/csv" : name.endsWith(".png") ? "image/png" : name.endsWith(".html") ? "text/html" : name.endsWith(".json") ? "application/json" : "text/markdown";
  return { id, parentId, rootId, kind: "file", name, path: "", version: 4, size: 2_000, mediaType, updatedAt: ago(minutes), updatedBy: who };
}

const LONG = "What our customers in Rotterdam, Osaka and São Paulo told us about exports, invites and everything else that got in their way this year.md";
const LAUNCH = ["launch-plan.md", "emails.md", "faq.md", "press-kit.md", "social.md"];
const NODES: TreeNode[] = [
  ...TEAMS.map((each) => folder(each.rootId, null, each.name, each.rootId)),
  file("n-roadmap", "r-dev", "roadmap.md", "r-dev", 60 * HOUR),
  file("n-bugs", "r-dev", "bugs.csv", "r-dev", 16 * HOUR, by(RILEY)),
  file("n-notes", "r-dev", "release-notes.md", "r-dev", 70 * HOUR),
  folder("f-tasks", "r-dev", "tasks", "r-dev"),
  file("n-task", "f-tasks", "DEV-55 Dates show in UTC.md", "r-dev", 20, by(ALEX, OTTERFLO, "run-task")),
  folder("d-invite", "r-dev", "Invite screen", "r-dev"),
  file("n-manifest", "d-invite", "design.json", "r-dev", 72 * HOUR),
  folder("d-boards", "d-invite", "artboards", "r-dev"),
  file("n-board", "d-boards", "invite.html", "r-dev", 72 * HOUR),
  folder("f-launch", "r-mkt", "January launch", "r-mkt"),
  ...LAUNCH.map((name, index) => file(`n-launch-${index}`, "f-launch", name, "r-mkt", 30 * HOUR + index, by(SAM, CLAUDE, "run-launch"))),
  ...Array.from({ length: 4 }, (_, index) => file(`n-photo-${index}`, "f-launch", `booth-${index + 1}.png`, "r-mkt", 34 * HOUR, by(DANA))),
  file("n-long", "r-cs", LONG, "r-cs", 40 * HOUR, by(DANA)),
  file("n-japanese", "r-cs", "お客さまの声.md", "r-cs", 41 * HOUR, by(RILEY)),
];
const TREE: TreeState = loadTree(emptyTree, { full: true, cursor: "90", removed: [], nodes: NODES });
const NEW_WORKSPACE: TreeState = loadTree(emptyTree, { full: true, cursor: "2", removed: [], nodes: TEAMS.map((each) => folder(each.rootId, null, each.name, each.rootId)) });

/** File contents for the previews and the titles, as the storage service would send them. */
const CONTENT: Record<string, { text: string; mediaType: string }> = {
  "n-roadmap": { mediaType: "text/markdown", text: "# Roadmap\n\n## January\n\nA customer list that opens fast. Invites that always arrive. The new invite screen.\n\n## February\n\nExports people can schedule." },
  "n-bugs": { mediaType: "text/csv", text: "What happens,Who saw it\nCustomer list takes 6 seconds,Kestrel\nInvite emails bounce,Tidewell\nExports lose notes,4 customers\nDates show in UTC,Pinecrest\nSearch skips old notes,Oakline\n" },
  "n-notes": { mediaType: "text/markdown", text: "# What's new in Acme\n\n## December 25\n\nExports keep your customers' notes again.\n\n## December 18\n\nSee who last changed a customer." },
  "n-japanese": { mediaType: "text/markdown", text: "# お客さまの声、十二月のまとめ\n\n招待メールが届かない。" },
  "n-manifest": { mediaType: "application/json", text: '{"format":1,"order":["k3f9x2ab"],"files":{"k3f9x2ab":"invite.html"}}' },
  "n-board": {
    mediaType: "text/html",
    text:
      '<div data-artboard data-oid="k3f9x2ab" data-name="Invite" style="width: 1188px; height: 648px; background: #F1EDFB; display: flex; align-items: center; justify-content: center;">' +
      '<div data-oid="a1b2c3" data-name="Card" style="width: 672px; height: 456px; background: #FFFFFF; border-radius: 48px; display: flex; flex-direction: column; gap: 36px; padding: 60px;">' +
      '<p data-oid="d4e5f6" data-name="Title" style="font-size: 54px; font-weight: 600; color: #0E0F12;">Invite your team</p>' +
      '<div data-oid="g7h8i9" data-name="Field" style="width: 552px; height: 90px; border-radius: 18px; background: #F3F4F7;"></div>' +
      '<div data-oid="j1k2l3" data-name="Button" style="width: 552px; height: 96px; border-radius: 18px; background: #6D48D6;"></div></div></div>',
  },
};

/** A drawn picture for the image cards: shapes, not a photo. */
const PICTURE = `<svg xmlns="http://www.w3.org/2000/svg" width="640" height="400"><defs><linearGradient id="g" x1="0" y1="1" x2="1" y2="0"><stop offset="0" stop-color="#4A12E0"/><stop offset="1" stop-color="#FF7A30"/></linearGradient></defs><rect width="640" height="400" fill="url(#g)"/><circle cx="470" cy="150" r="70" fill="#FFF3EA" opacity="0.85"/><path d="M0 330 L180 210 L320 300 L460 230 L640 330 L640 400 L0 400Z" fill="#0E0F12" opacity="0.35"/></svg>`;

const STORAGE = {
  getText: async (nodeId: string) => {
    const content = CONTENT[nodeId];
    if (!content) throw new Error("No such file");
    return { text: content.text, mediaType: content.mediaType, version: 4, contentHash: null };
  },
  getContent: async (nodeId: string) => {
    const content = CONTENT[nodeId];
    const blob = content ? new Blob([content.text], { type: content.mediaType }) : new Blob([PICTURE], { type: "image/svg+xml" });
    return { blob, mediaType: blob.type, version: 4, contentHash: null };
  },
} as unknown as StorageClient;

// What changed ---------------------------------------------------------------------------------------

let seq = 200;
function change(nodeId: string, minutes: number, who: ReturnType<typeof by>, kind: HomeChange["kind"] = "update", name?: string): HomeChange {
  const node = NODES.find((each) => each.id === nodeId);
  return {
    seq: (seq -= 1),
    nodeId,
    rootId: node?.rootId ?? "r-dev",
    fromRootId: null,
    parentId: node?.parentId ?? "r-dev",
    kind,
    nodeKind: node?.kind ?? "file",
    name: name ?? node!.name,
    path: name ? `/Development/${name}` : "",
    version: 4,
    size: 2_000,
    mediaType: node?.mediaType ?? "text/markdown",
    by: { ...who, device: null },
    at: ago(minutes),
  };
}
const run = (id: string, state: HomeRunWithLines["state"], agent: Agent, person: Person, lines: HomeRunWithLines["lines"] = []): HomeRunWithLines => ({
  id,
  status: state === "working" ? "running" : "finished",
  state,
  agent,
  person,
  chatId: null,
  taskId: null,
  finishedAt: state === "working" ? null : ago(10),
  lines,
});
const comment = (nodeId: string, minutes: number, author: Person, body: string): HomeComment => {
  const node = NODES.find((each) => each.id === nodeId)!;
  return { id: `c-${minutes}`, threadId: "c-1", nodeId, rootId: node.rootId, name: node.name, path: "", nodeKind: node.kind, mediaType: node.mediaType ?? null, body, author, agent: null, at: ago(minutes) };
};
const suggestion = (nodeId: string, minutes: number): HomeSuggestion => {
  const node = NODES.find((each) => each.id === nodeId)!;
  return { nodeId, rootId: node.rootId, name: node.name, path: "", nodeKind: node.kind, mediaType: node.mediaType ?? null, version: 4, reason: "edited", at: ago(minutes), by: null, runId: null };
};
const repo = (id: string, minutes: number, patch: Partial<RepoChange>): RepoChange => ({
  id,
  repo: "acme/acme-app",
  name: "acme-app",
  path: "/Development/acme-app",
  nodeId: "f-app",
  mountId: "m-1",
  teamId: "t-r-dev",
  branch: null,
  title: "Changes in acme-app",
  agent: OTTERFLO,
  person: ALEX,
  chatId: null,
  added: null,
  removed: null,
  files: 3,
  commits: 1,
  pullRequest: null,
  at: ago(minutes),
  ...patch,
});
const pull = (number: number, title: string, state: "open" | "merged") => ({ number, url: `https://github.example/acme/acme-app/pull/${number}`, state, draft: false, title, checks: null }) as RepoChange["pullRequest"];

const NOTHING: HomeWithRepos = { since: SINCE, suggestions: [], changes: [], runs: [], comments: [], repoChanges: [], more: false };
const HOME: HomeWithRepos = {
  ...NOTHING,
  suggestions: [suggestion("n-roadmap", 5), suggestion("n-bugs", 6), suggestion("n-notes", 7), suggestion("n-board", 8)],
  changes: [change("n-bugs", 16 * HOUR + 20, by(RILEY)), change("n-roadmap", 61 * HOUR + 30, by(CASEY)), change("n-task", 20, by(ALEX, OTTERFLO, "run-task"))],
  runs: [run("run-task", "working", OTTERFLO, ALEX)],
  comments: [comment("n-board", 30 * HOUR, SAM, "Looks like mine. Make the question bigger.")],
  repoChanges: [
    repo("b-1", 48, { title: "The customer list opens faster", chatId: "chat-1", added: 64, removed: 21, pullRequest: pull(214, "The customer list opens faster", "open") }),
    repo("b-2", 61 * HOUR + 48, { title: "Exports keep customers’ notes again", chatId: "chat-2", added: 42, removed: 9, pullRequest: pull(213, "Exports keep customers’ notes again", "merged") }),
  ],
};
/** The kinds of rows that `HOME` has none of. */
const OTHER_ROWS: HomeWithRepos = {
  ...HOME,
  changes: [
    ...LAUNCH.map((_, index) => change(`n-launch-${index}`, 30 * HOUR + index, by(SAM, CLAUDE, "run-launch"))),
    ...Array.from({ length: 4 }, (_, index) => change(`n-photo-${index}`, 34 * HOUR + index, by(DANA), "create")),
    change("n-gone", 36 * HOUR, by(CASEY), "delete", "old-plan.md"),
    change("n-long", 40 * HOUR, by(DANA)),
    change("n-japanese", 41 * HOUR, by(RILEY), "rename"),
    change("f-launch", 42 * HOUR, by(ALEX), "rename"),
  ],
  // A routine started it, so the row has the routine's icon and name.
  runs: [{ ...run("run-launch", "open", CLAUDE, SAM), routine: { id: "r-launch", name: "Launch notes" } }],
  comments: [comment("n-roadmap", 29 * HOUR, RILEY, "I can ask the nine how often they would want a file."), comment("n-roadmap", 33 * HOUR, DANA, "The list first, please.")],
  repoChanges: [repo("b-3", 28 * HOUR, { person: RILEY })],
};

const WORK = (() => {
  const entry = (id: string, title: string, seconds: number, currentStep: string | null, patch: Partial<ActiveRunEntry> = {}): ActiveRunEntry => ({
    id,
    kind: "chat",
    title,
    target: { chatId: `chat-${id}` },
    status: "running",
    waiting: null,
    currentStep,
    place: { kind: "cloud", name: "Otterflo cloud" },
    startedAt: new Date(Date.now() - seconds * 1000).toISOString(),
    costUsd: 0.2,
    agent: OTTERFLO,
    startedBy: ALEX,
    canStop: true,
    helpers: null,
    ...patch,
  });
  const entries = [
    entry("w-1", "Invite emails bounce", 252, "Running the tests, 88 of 212"),
    entry("w-2", "Dates show in UTC", 65, "Editing format-date.ts"),
    entry("w-3", "Exports email", 41, null, { status: "waiting_approval", waiting: { kind: "approval", id: "a-1", label: "Send the exports email?" } as ActiveRunEntry["waiting"] }),
    entry("w-4", "Weekly bug digest", 38, "Reading 14 new rows", { startedBy: RILEY }),
  ];
  const about = (branch: string | null) => ({ about: { kind: "repo" as const, name: "acme-app", path: "/Development/acme-app", nodeId: "f-app", teamId: "t-r-dev", mountId: "m-1", branch }, changes: null, pullRequest: null });
  const places = placesOf(TREE, BY_ROOT);
  const chats = { "chat-w-1": { chatId: "chat-w-1", ...about("fix/invite-bounce") }, "chat-w-2": { chatId: "chat-w-2", ...about("fix/local-dates") }, "chat-w-3": { chatId: "chat-w-3", ...about(null) }, "chat-w-4": { chatId: "chat-w-4", ...about(null) } };
  return workRows(entries.flatMap((each) => runningRow(each, null, ALEX.userId) ?? []), ALEX.userId, { chats, tree: TREE, places, routines: new Map() });
})();

// The boards -----------------------------------------------------------------------------------------

const link: LinkTo = () => ({ href: "#", onClick: (event) => event.preventDefault() });

/** Where the message box is, as large as it is. */
const Box = ({ words }: { words?: string }) => (
  <div className={cn("h-[122px] rounded-[20px] border border-line-raised bg-card px-[18px] py-[17px] text-md", !words && "text-muted-foreground")}>{words ?? "What do you want to get done?"}</div>
);

/** One Home with the gallery's fixtures (also the shell gallery's Home, routes/dev/shell-gallery.tsx). */
export function Board({
  home = HOME,
  state = TREE,
  detailed = false,
  firstDay,
  loading = false,
  failed = null,
  width,
  height = 860,
}: {
  home?: HomeWithRepos | null;
  state?: TreeState;
  /** With More detail on. */
  detailed?: boolean;
  /** Somebody's first day. */
  firstDay?: FirstDaySample;
  loading?: boolean;
  failed?: "files" | "changes" | null;
  /** A fixed width, for a narrow Home; else the board's. */
  width?: number;
  height?: number | string;
}) {
  const { words, ...first } = firstDay ? firstDaySample(firstDay, ACTIVE.workspace.name, TEAMS) : { words: undefined };
  return (
    <div className="flex shrink-0 overflow-hidden rounded-lg border border-border" style={{ width, height }}>
      <FilesHomeView
        {...first}
        greeting={firstDay ? welcome(ACTIVE.workspace.name, ALEX.name) : "Good morning, Alex"}
        box={<Box words={words} />}
        working={detailed ? <WorkingNowView rows={WORK} me={ALEX.userId} link={link} onSheet={() => undefined} failed={false} onRetry={() => undefined} /> : null}
        workspace={ACTIVE.workspace}
        me={ALEX.userId}
        state={state}
        storage={STORAGE}
        places={placesOf(state, BY_ROOT)}
        pictures={new Map()}
        home={home}
        chats={{}}
        now={NOW}
        link={link}
        loading={loading}
        failed={failed}
        onRetry={() => undefined}
      />
    </div>
  );
}

/** With a folder among them, whose mark looks among the team folders and the repos. */
function OtherRows() {
  const queryClient = useQueryClient();
  useState(() => {
    queryClient.setQueryData(queryKeys.teams(ACTIVE.workspace.id), TEAMS);
    queryClient.setQueryData(githubKeys.mounts(ACTIVE.workspace.id), []);
  });
  return <Board home={OTHER_ROWS} />;
}

const BOARDS: Array<{ id: string; title: string; board: () => ReactNode }> = [
  { id: "home", title: "Home", board: () => <Board /> },
  { id: "detail", title: "With More detail: what works now", board: () => <Board detailed height={1100} /> },
  { id: "rows", title: "The other kinds of rows", board: OtherRows },
  { id: "nothing-changed", title: "Nothing changed since the last visit", board: () => <Board home={{ ...NOTHING, suggestions: HOME.suggestions }} height={560} /> },
  { id: "loading", title: "Loading", board: () => <Board loading home={null} state={emptyTree} /> },
  { id: "failed-changes", title: "What changed can't be read", board: () => <Board failed="changes" home={null} height={620} /> },
  { id: "failed-files", title: "The files can't be read", board: () => <Board failed="files" home={null} state={emptyTree} height={560} /> },
  { id: "new", title: "A new company's first day", board: () => <Board firstDay="company" home={NOTHING} state={NEW_WORKSPACE} height={900} /> },
  { id: "bare", title: "A new company nothing is known of, without a model", board: () => <Board firstDay="bare" home={NOTHING} state={NEW_WORKSPACE} height={900} /> },
  { id: "joined", title: "Somebody who has just joined", board: () => <Board firstDay="joined" home={{ ...HOME, since: null }} height={1100} /> },
  { id: "teamspace-plugins", title: "A team folder's plugins", board: TeamspacePluginsSample },
];

/** Under 700 a team folder shows its icon only and the cards are two in a row; under 560 a row's time stands over its tags. */
const NARROW = [680, 480, 340];

function NarrowPanel({ theme }: { theme: GalleryTheme }) {
  return (
    <ThemePanel theme={theme}>
      <div className="flex flex-wrap items-start gap-6">
        {NARROW.map((width) => (
          <Specimen key={width} label={`${width}px wide`}>
            <Board width={width} height={1300} detailed />
            <Board width={width} height={1300} firstDay="company" home={NOTHING} state={NEW_WORKSPACE} />
          </Specimen>
        ))}
      </div>
    </ThemePanel>
  );
}

/** The workspace, queries and runtime the boards need, with nothing behind them. */
export function HomeGalleryProviders({ children }: { children: ReactNode }) {
  const [queryClient] = useState(() => new QueryClient({ defaultOptions: { queries: { retry: false, staleTime: Infinity } } }));
  return (
    <QueryClientProvider client={queryClient}>
      <ActiveWorkspaceContext value={ACTIVE}>
        <WorkspaceRuntimeProvider workspaceId="ws-gallery">{children}</WorkspaceRuntimeProvider>
      </ActiveWorkspaceContext>
    </QueryClientProvider>
  );
}

export function FilesHomeGallery() {
  return (
    <HomeGalleryProviders>
      <div className="min-h-svh bg-muted/40 px-8 py-8">
        <div className="mx-auto flex max-w-[2400px] flex-col gap-10">
          <h1 className="text-lg font-semibold">Home: every state</h1>
          {BOARDS.map(({ id, title, board }, index) => (
            <div key={id} data-shot={id}>
              <BoardPair id={id} number={String(index + 1).padStart(2, "0")} title={title} board={board} />
            </div>
          ))}
          <section id="narrow" data-shot="narrow" className="flex scroll-mt-16 flex-col gap-3">
            <h2 className="flex items-baseline gap-2 px-1 text-md font-semibold tracking-[-0.01em]">
              <span className="text-xs font-normal text-muted-foreground">{BOARDS.length + 1}</span>Narrow
            </h2>
            <NarrowPanel theme="light" />
            <NarrowPanel theme="dark" />
          </section>
        </div>
      </div>
    </HomeGalleryProviders>
  );
}
