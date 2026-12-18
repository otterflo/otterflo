import { useState, type ReactNode } from "react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cn } from "@otterflo/ui/lib/utils";
import type { ActiveWorkspace } from "@/lib/api/use-workspace";
import { ActiveWorkspaceContext } from "@/lib/api/use-workspace";
import type { TreeNode } from "@/lib/tree/tree-state";
import { ThemePanel, type GalleryTheme } from "@/routes/dev/gallery-kit";
import { githubKeys } from "./api";
import { DEFAULT_PULL_FILTERS, pullListKeys } from "./pull-list/api";
import { PullListTab } from "./pull-list/pull-list-tab";
import type { PullList, PullListFilters, PullRow, PullViewCounts } from "./pull-list/types";
import { RepoFolderView } from "./repo-view";
import type { RepoTab } from "./repo-tabs";
import type { RepoBranch, RepoFile, RepoMount, RepoTree } from "./types";

/*
 * Development only (`/dev/github-repo-page`): the repo page's tabs (G9) and its Pull requests tab
 * (G12) on made-up data, light and dark, at the workbench's width beside the side panel (1100), for
 * review and screenshots (contracts/github.md, "The repo page"), with GitHub refusing the list (the
 * open list under the reason) and an installation without Checks (rows without checks). `?board=pulls`
 * shows one board alone.
 */

const NOW = Date.now();
const hoursAgo = (hours: number) => new Date(NOW - hours * 3_600_000).toISOString();
const WS = "ws-gallery";

const ACTIVE: ActiveWorkspace = {
  me: { user: { id: "u-alex", name: "Alex Morgan", email: "alex@acme.example", image: null }, workspaces: [], activeWorkspaceId: WS },
  workspace: { id: WS, name: "Acme Studio", slug: "acme", role: "member" },
};

const MOUNT: RepoMount = {
  id: "m-acme-api",
  teamId: "t-general",
  path: "/General/api",
  name: "api",
  repo: "acme/api",
  defaultBranch: "main",
  status: "connected",
  createdAt: hoursAgo(24 * 30),
};

const NODE: TreeNode = { id: "n-api", parentId: null, rootId: "r-general", kind: "folder", name: "api", path: "/General/api", updatedAt: hoursAgo(2) } as TreeNode;

const BOT = { login: "otterflo[bot]", name: null, avatarUrl: null, kind: "bot" as const };
const person = (login: string, name: string) => ({ login, name, avatarUrl: null, kind: "person" as const });
const PASS = { state: "passed" as const, total: 4, passed: 4, failed: 0, running: 0 };
const FAIL = { state: "failed" as const, total: 4, passed: 3, failed: 1, running: 0 };
const RUN = { state: "running" as const, total: 4, passed: 2, failed: 0, running: 2 };

const row = (number: number, title: string, branch: string, hours: number, patch: Partial<PullRow>): PullRow => ({
  number,
  title,
  url: `https://github.com/acme/api/pull/${number}`,
  state: "open",
  draft: false,
  branch,
  baseBranch: "main",
  author: BOT,
  openedFor: null,
  checks: PASS,
  review: null,
  comments: 0,
  createdAt: hoursAgo(hours + 12),
  updatedAt: hoursAgo(hours),
  ...patch,
});

const FIRST_NINE: PullRow[] = [
  row(1482, "Retry-After on rate-limited pricing calls", "otterflo/chat-3a43f0e1-retry-after", 2, { openedFor: { userId: "u-alex", name: "Alex Morgan" }, checks: FAIL, review: "review_required", comments: 3 }),
  row(1479, "Cursor pagination for /v1/invoices", "otterflo/ACME-131-cursor-pagination", 5, { openedFor: { userId: "u-sam", name: "Sam Taylor" }, review: "approved", comments: 6 }),
  row(1475, "Webhook signatures on unicode bodies", "dana/webhook-unicode", 26, { author: person("danabrooks", "Dana Brooks"), checks: RUN, review: "changes_requested", comments: 4 }),
  row(1471, "Idempotency keys on POST /v1/charges", "otterflo/ACME-118-idempotency-keys", 50, { openedFor: { userId: "u-alex", name: "Alex Morgan" }, review: "approved", comments: 8 }),
  row(1468, "Pricing page copy for the spring launch", "sam/pricing-copy", 74, { author: person("samtaylor", "Sam Taylor"), draft: true, comments: 1 }),
  row(1466, "Retry jobs after a worker restart", "otterflo/ACME-127-retry-jobs", 75, { openedFor: { userId: "u-dana", name: "Dana Brooks" }, checks: FAIL, review: "review_required", comments: 2 }),
  row(1461, "Rate limits docs: per-plan tables", "alex/rate-limit-docs", 98, { author: person("alexmorgan", "Alex Morgan"), draft: true }),
  row(1458, "Stream large exports instead of buffering", "otterflo/chat-91c2a7d4-stream-exports", 122, { openedFor: { userId: "u-sam", name: "Sam Taylor" }, checks: RUN, review: "changes_requested", comments: 5 }),
  row(1455, "Bump the API client to 4.2", "otterflo/routine-weekly-deps", 146, { openedFor: { userId: "u-dana", name: "Dana Brooks" }, review: "approved", comments: 1 }),
];
const MORE: PullRow[] = Array.from({ length: 16 }, (_, index) =>
  row(1450 - index * 3, `Follow-up ${index + 1}: tidy the ${["billing", "auth", "exports", "webhooks"][index % 4]} module`, `otterflo/ACME-${100 - index}-tidy`, 170 + index * 20, {
    openedFor: { userId: "u-alex", name: ["Alex Morgan", "Sam Taylor", "Dana Brooks"][index % 3]! },
    checks: index % 5 === 0 ? FAIL : PASS,
    review: index % 3 === 0 ? "approved" : "review_required",
    comments: index % 4,
  }),
);

const LIST: PullList = {
  items: [...FIRST_NINE, ...MORE],
  total: 132,
  offset: 0,
  pageSize: 25,
  prevCursor: null,
  nextCursor: "next",
  counts: { open: 132, closed: 1204 },
  viewer: { login: "alexmorgan", needsReconnect: false },
  fallback: null,
  checksUnavailable: null,
};
const COUNTS: PullViewCounts = { review: 6, mine: 9, agents: 87, failing: 4 };

const CLOSED_FILTERS: PullListFilters = { ...DEFAULT_PULL_FILTERS, state: "closed" };
const CLOSED: PullList = {
  ...LIST,
  total: 1204,
  items: [
    row(1480, "Drop the legacy v0 endpoints", "otterflo/ACME-129-drop-v0", 3, { state: "merged", openedFor: { userId: "u-sam", name: "Sam Taylor" }, review: "approved", comments: 2 }),
    row(1477, "Try a second rate limiter", "dana/limiter-b", 30, { state: "closed", author: person("danabrooks", "Dana Brooks"), checks: FAIL, comments: 7 }),
  ],
};
const CLOSED_COUNTS: PullViewCounts = { review: 0, mine: 214, agents: 902, failing: 37 };

const NO_ACCOUNT_FILTERS: PullListFilters = { ...DEFAULT_PULL_FILTERS, view: "review" };
const NO_ACCOUNT: PullList = { ...LIST, viewer: { login: null, needsReconnect: false } };
const NO_ACCOUNT_COUNTS: PullViewCounts = { ...COUNTS, review: null, mine: 4 };

const EMPTY_FILTERS: PullListFilters = { ...DEFAULT_PULL_FILTERS, q: "refund ledger" };
const EMPTY: PullList = { ...LIST, items: [], total: 0, counts: { open: 0, closed: 3 } };
const EMPTY_COUNTS: PullViewCounts = { review: 0, mine: 0, agents: 0, failing: 0 };

/** What the open list fallen back to knows: no checks, review or comment count. */
const NONE = { state: "none" as const, total: 0, passed: 0, failed: 0, running: 0 };
const bare = (pull: PullRow): PullRow => ({ ...pull, checks: NONE, review: null, comments: null });
const SETTINGS = "https://github.com/organizations/acme/settings/installations/9001";

// GitHub refused the list (the App's new permissions not accepted): the open list, under why. Asked for Yours, by Sam.
const FALLBACK_FILTERS: PullListFilters = { ...DEFAULT_PULL_FILTERS, view: "mine", author: "samtaylor" };
const FALLBACK: PullList = {
  ...LIST,
  items: [...FIRST_NINE, ...MORE.slice(0, 11)].map(bare),
  total: 20,
  pageSize: 100,
  nextCursor: null,
  counts: { open: 20, closed: null },
  fallback: {
    reason: "permissions",
    message: "Otterflo's GitHub App needs new permissions on acme. An owner of acme accepts them on GitHub.",
    url: SETTINGS,
    retryAt: null,
    detail: "GitHub answered 403: Otterflo’s GitHub App hasn’t been granted what this call needs on this account yet. An owner of the account accepts the App’s new permissions on GitHub.",
  },
};

// GitHub's search limit: a search fell back, with the time GitHub gave.
const LIMITED_FILTERS: PullListFilters = { ...DEFAULT_PULL_FILTERS, q: "retry" };
const LIMITED: PullList = {
  ...FALLBACK,
  fallback: {
    reason: "rate_limited",
    message: "GitHub's search limit is used up until 14:02 UTC. Try again then.",
    url: null,
    retryAt: new Date(NOW + 120_000).toISOString(),
    detail: "GitHub answered 403: You have exceeded a secondary rate limit. Please wait a few minutes before you try again.",
  },
};

// An installation without Checks or Commit statuses: the rows without checks, and a quiet line.
const NO_CHECKS_FILTERS: PullListFilters = { ...DEFAULT_PULL_FILTERS, sort: "created" };
const NO_CHECKS: PullList = {
  ...LIST,
  items: LIST.items.map((pull) => ({ ...pull, checks: NONE })),
  checksUnavailable: {
    message: "Checks aren't shown. Otterflo's GitHub App needs new permissions on acme. An owner of acme accepts them on GitHub.",
    url: SETTINGS,
    detail: "FORBIDDEN at repository.list.nodes.0.commits.nodes.0.commit.statusCheckRollup: Resource not accessible by integration",
  },
};

const TREE: RepoTree = {
  ref: "main",
  path: "",
  lastCommit: { message: "Cursor pagination for /v1/invoices (#1479)", author: "Sam Taylor", date: hoursAgo(5) },
  entries: [
    { name: ".github", path: ".github", kind: "folder", lastCommit: { message: "Run the contract tests on every pull request", date: hoursAgo(24 * 9) } },
    { name: "src", path: "src", kind: "folder", lastCommit: { message: "Cursor pagination for /v1/invoices (#1479)", date: hoursAgo(5) } },
    { name: "test", path: "test", kind: "folder", lastCommit: { message: "Idempotency keys on POST /v1/charges (#1471)", date: hoursAgo(50) } },
    { name: "README.md", path: "README.md", kind: "file", lastCommit: { message: "Say how to run the API locally", date: hoursAgo(24 * 3) } },
    { name: "package.json", path: "package.json", kind: "file", lastCommit: { message: "Bump the API client to 4.2", date: hoursAgo(24 * 6) } },
  ],
};

const README: RepoFile = {
  ref: "main",
  path: "README.md",
  size: 420,
  text: "# Acme API\n\nThe REST API behind Acme Studio: invoices, charges and webhooks.\n\n## Run it locally\n\n1. `pnpm install`\n2. `pnpm dev`, then open http://localhost:4000/docs\n\nPull requests run the contract tests. See [CONTRIBUTING.md](https://acme.example/contributing).\n",
  truncated: false,
};

const BRANCHES: RepoBranch[] = [
  { name: "main", default: true, task: null, pullRequest: null },
  { name: "otterflo/ACME-131-cursor-pagination", default: false, task: { id: "ACME-131", title: "Cursor pagination" }, pullRequest: { number: 1479, url: "", title: "", state: "open", draft: false, headSha: null, mergedAt: null } },
  { name: "otterflo/ACME-140-refund-webhooks", default: false, sha: null, waitingPush: true, waitingCommits: 2, task: { id: "ACME-140", title: "Refund webhooks" }, pullRequest: null },
  { name: "otterflo/chat-3a43f0e1-retry-after", default: false, task: null, chat: { id: "c-1", title: "Retry-After on rate-limited pricing calls" }, pullRequest: { number: 1482, url: "", title: "", state: "open", draft: false, headSha: null, mergedAt: null } },
  { name: "otterflo/chat-77d0b2c9-tidy-errors", default: false, task: null, chat: { id: "c-2", title: null }, pullRequest: null },
];

function seeded(): QueryClient {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, staleTime: Infinity } } });
  client.setQueryData(githubKeys.tree(WS, MOUNT.id, "main", ""), TREE);
  client.setQueryData(githubKeys.file(WS, MOUNT.id, "main", "README.md"), README);
  client.setQueryData(githubKeys.branches(WS, MOUNT.id), BRANCHES);
  client.setQueryData(githubKeys.mounts(WS), [MOUNT]);
  client.setQueryData(["workspaces", WS, "teams"], []);
  const seed = (filters: PullListFilters, list: PullList, counts: PullViewCounts | null) => {
    client.setQueryData(pullListKeys.list(WS, MOUNT.id, filters), list);
    if (counts) client.setQueryData(pullListKeys.views(WS, MOUNT.id, filters), counts);
  };
  seed(DEFAULT_PULL_FILTERS, LIST, COUNTS);
  seed(CLOSED_FILTERS, CLOSED, CLOSED_COUNTS);
  seed(NO_ACCOUNT_FILTERS, NO_ACCOUNT, NO_ACCOUNT_COUNTS);
  seed(EMPTY_FILTERS, EMPTY, EMPTY_COUNTS);
  seed(FALLBACK_FILTERS, FALLBACK, null);
  seed(LIMITED_FILTERS, LIMITED, null);
  seed(NO_CHECKS_FILTERS, NO_CHECKS, { ...COUNTS, failing: null });
  return client;
}

/** The repo page at the workbench's width, with its tab picked here. */
function Page({ tab: first }: { tab: RepoTab }) {
  const [tab, setTab] = useState(first);
  return (
    <div className="flex h-[900px] w-[1100px] flex-col overflow-hidden bg-background">
      <RepoFolderView node={NODE} mount={MOUNT} tab={tab} onTab={setTab} />
    </div>
  );
}

/** The Pull requests tab alone, on its own filters. */
function List({ filters: first }: { filters: PullListFilters }) {
  const [filters, setFilters] = useState(first);
  return (
    <div className="w-[1100px] bg-background">
      <PullListTab mount={MOUNT} filters={filters} onFilters={setFilters} />
    </div>
  );
}

const BOARDS: Array<{ id: string; title: string; board: () => ReactNode }> = [
  { id: "pulls", title: "G12 · Pull requests: 132 open, 25 a page", board: () => <Page tab="pulls" /> },
  { id: "code", title: "G9 · Code: the files on main and the README", board: () => <Page tab="code" /> },
  { id: "branches", title: "Branches: from tasks and chats", board: () => <Page tab="branches" /> },
  { id: "closed", title: "Pull requests, Closed: merged and closed marks", board: () => <List filters={CLOSED_FILTERS} /> },
  { id: "no-account", title: "Needs your review, without a GitHub account", board: () => <List filters={NO_ACCOUNT_FILTERS} /> },
  { id: "empty", title: "Nothing matches the filters", board: () => <List filters={EMPTY_FILTERS} /> },
  { id: "fallback", title: "GitHub refused the list (new permissions not accepted): the open list, under why", board: () => <List filters={FALLBACK_FILTERS} /> },
  { id: "limited", title: "GitHub's search limit: a search falls back, with the time", board: () => <List filters={LIMITED_FILTERS} /> },
  { id: "no-checks", title: "Checks and Commit statuses not accepted: the rows without checks", board: () => <List filters={NO_CHECKS_FILTERS} /> },
];

export function GithubRepoPageGallery() {
  const [client] = useState(seeded);
  const params = typeof window === "undefined" ? new URLSearchParams() : new URLSearchParams(window.location.search);
  const only = params.get("board");
  const theme = (params.get("theme") === "dark" ? "dark" : params.get("theme") === "light" ? "light" : null) as GalleryTheme | null;
  const boards = only ? BOARDS.filter((board) => board.id === only) : BOARDS;
  return (
    <QueryClientProvider client={client}>
      <ActiveWorkspaceContext value={ACTIVE}>
        <div className={cn("min-h-svh bg-muted/40", only ? "p-0" : "px-8 py-8")}>
          <div className={cn("flex flex-col", only ? "gap-0" : "gap-10")}>
            {only ? null : <h1 className="text-lg font-semibold">The repo page: tabs (G9) and the pull request list (G12)</h1>}
            {boards.map((board) => (
              <section key={board.id} data-shot={board.id} className="flex flex-col gap-3">
                {only ? null : <h2 className="text-md font-semibold">{board.title}</h2>}
                <div className={cn("flex gap-4", only ? "flex-col" : "flex-col")}>
                  {(theme ? [theme] : (["light", "dark"] as const)).map((each) => (
                    <div key={each} className="w-fit">
                      <ThemePanel theme={each}>
                        <div className="-mx-6 -mt-5 -mb-8">{board.board()}</div>
                      </ThemePanel>
                    </div>
                  ))}
                </div>
              </section>
            ))}
          </div>
        </div>
      </ActiveWorkspaceContext>
    </QueryClientProvider>
  );
}
