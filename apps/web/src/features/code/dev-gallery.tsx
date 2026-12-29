import { useMemo, useState, type ReactNode } from "react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import type { DiffAnchor, DiffFile, DiffLine } from "@otterflo/diff";
import { DiffView, FileDiff, type DiffLayout } from "@/features/diff";
import type { GithubAccount } from "@/features/github/accounts";
import { githubAccountKeys } from "@/features/github/accounts/api";
import { BRANCH_FILES, rateLimitLine, TURN_FILES } from "@/features/github/changes/fixtures";
import { errorText, PullApiContext } from "@/features/github/pull/api";
import { DraftsProvider, PullScope } from "@/features/github/pull/context";
import { ALEX, createFakePullApi, DANA, fakeState, MERGE_STATES, NOW, PAGE_READY, PULL_FILES, THREAD_LINE_39, THREAD_RESOLVED, VIEWER_THROUGH_APP, WHERE, type FakeState } from "@/features/github/pull/fixtures";
import type { PullPage } from "@/features/github/pull/types";
import { useChangeActs } from "./change-acts";
import { ChangeDocument, NOTHING_OPEN, type ChangeOpen } from "./change-document";
import type { AtWork } from "./change-head";
import { ChangeMenu } from "./change-menu";
import { usePull } from "./change-page";
import { changeView } from "./change-view";
import { BRANCHES, BranchScene } from "./dev-branch";
import { ReviewScene } from "./dev-review";

/**
 * Code's parts on made-up data, for looking at (`/dev/code?show=file`, development only). One scene at a
 * time, as large as the window, so that it scrolls the way the app does.
 */
export function CodeGallery() {
  const query = new URLSearchParams(window.location.search);
  const show = query.get("show") ?? "";
  const Scene = SCENES[show];
  if (Scene) return <Scene />;
  const states: Record<string, object> = { change: CHANGES, branch: BRANCHES };
  const links = Object.keys(SCENES).flatMap((name) => (states[name] ? Object.keys(states[name]).map((state) => `show=${name}&state=${state}`) : [`show=${name}`]));
  return (
    <ul className="flex flex-col gap-1 p-8 text-sm">
      {links.map((link) => (
        <li key={link}>
          <a href={`/dev/code?${link}`} className="text-link hover:underline">
            {link.replace(/^show=|&state=/g, " ")}
          </a>
        </li>
      ))}
    </ul>
  );
}

// A change's page ------------------------------------------------------------------------------------

interface MadeChange {
  page: PullPage;
  state?: Partial<FakeState>;
  work?: Partial<AtWork>;
}

const { can: MAY } = VIEWER_THROUGH_APP;
const MAY_NOT = { allowed: false, actsAs: "none" as const, reason: "Connect GitHub to merge as yourself." };
const READY = { ...PAGE_READY, conversation: { ...PAGE_READY.conversation!, taskId: null, taskTitle: null, taskStatus: null, chatId: "chat-1", chatTitle: "Slow customer list" } };

/** Every state of the page: what GitHub says, who looks at it, who works on it, and what can't be read. */
const CHANGES: Record<string, MadeChange> = {
  ...Object.fromEntries(MERGE_STATES.map(({ id, page }) => [id, { page }])),
  chat: { page: READY },
  "through-app": { page: { ...READY, viewer: VIEWER_THROUGH_APP } },
  "may-not": { page: { ...READY, viewer: { ...VIEWER_THROUGH_APP, can: { ...MAY, merge: MAY_NOT, auto_merge: MAY_NOT, update_branch: MAY_NOT, fix: { ...MAY_NOT, reason: null }, edit: MAY_NOT, close: MAY_NOT } } } },
  asked: { page: { ...READY, viewer: { ...READY.viewer, userId: DANA.otterflo!.userId, name: DANA.name!, github: { ...READY.viewer.github, login: DANA.login } }, reviewers: [{ person: DANA, team: null, state: "waiting", at: null }] } },
  working: { page: READY, work: {} },
  "working-asks": { page: READY, work: { words: { state: "asks", text: "Push 2 commits to fix/customer-list" }, helpers: 2 } },
  "working-waits": { page: READY, work: { words: { state: "waits", text: "Otterflo waits for Sam" }, onStop: undefined } },
  "checks-failed-not-required": {
    page: { ...READY, checks: { ...READY.checks, passed: 2, failed: 1, items: READY.checks.items.map((check) => (check.name === "lint" ? { ...check, conclusion: "failure", required: false } : check)) } },
  },
  "checks-unread": { page: { ...READY, checks: { total: 0, passed: 0, failed: 0, running: 0, items: [], problem: { message: "Checks aren't shown: Otterflo needs to read checks on acme/api.", url: "https://github.com/settings/installations" } } } },
  "no-checks": { page: { ...READY, checks: { total: 0, passed: 0, failed: 0, running: 0, items: [] } } },
  person: { page: { ...PAGE_READY, body: "", bodyBy: null, madeBy: null, author: ALEX, conversation: null, watch: null, reviewers: [] }, state: { timeline: [], threads: { threads: [], drafts: [] } } },
  empty: { page: { ...READY, body: "", counts: { ...READY.counts, files: 0, additions: 0, deletions: 0 } }, state: { files: { ...PULL_FILES, stats: { files: 0, additions: 0, deletions: 0 }, files: [], viewed: {} } } },
  many: { page: { ...READY, counts: { ...READY.counts, files: 312 } } },
  long: {
    page: {
      ...READY,
      title: "Return Retry-After on every rate-limited response, for the public API, the internal one and the two that partners still use",
      headBranch: "otterflo/ACME-142-return-retry-after-on-every-rate-limited-response-for-the-public-and-the-internal-api",
      repo: "acme/the-api-that-everything-else-is-built-on",
    },
  },
  threads: { page: PAGE_READY, state: { threads: { threads: [THREAD_LINE_39, THREAD_RESOLVED], drafts: [] } } },
  // The first file changed again after they were written, so it shows its name.
  words: { page: READY, state: { files: { ...PULL_FILES, words: Object.fromEntries(PULL_FILES.files.slice(1).map(({ path }) => [path, /test/.test(path) ? "Checks that a limited answer says when to try again" : "Tells people what each error means and what they can do about it"])) } } },
};

const odd = (): DiffFile[] => {
  const file = TURN_FILES[0]!;
  return [
    ...Array.from({ length: 12 }, (_, i) => added(`apps/a-service-with-a-long-name/src/features/customers/components/list/customer-list-row-${i}.tsx`, 40 + i)),
    { ...file, path: "src/lib/limits.ts", oldPath: "src/middleware/rate-limit.ts", status: "renamed" },
    { ...file, path: "public/logo.png", hunks: [], binary: true, additions: 0, deletions: 0 },
    { ...added("pnpm-lock.yaml", 900), generated: true },
    { ...file, path: "src/data/countries.json", hunks: [], omitted: "too_large", additions: 20_000, deletions: 0 },
    ...Array.from({ length: 296 }, (_, i) => added(`src/module-${i}/index.ts`, 40 + (i % 60))),
  ];
};

function OneChange() {
  const query = new URLSearchParams(window.location.search);
  const id = query.get("state") ?? "ready";
  const made = CHANGES[id] ?? CHANGES.ready!;
  const [client] = useState(() => {
    const client = new QueryClient({ defaultOptions: { queries: { retry: false, refetchInterval: false, refetchOnWindowFocus: false, staleTime: 60_000 } } });
    const account = { login: "alexmorgan", name: "Alex Morgan", avatarUrl: null, githubUserId: "1", connectedAt: NOW.toISOString(), status: "active", statusReason: null } as const;
    client.setQueryData<GithubAccount>(githubAccountKeys.account(), { available: true, reason: null, provider: "direct", connection: made.page.viewer.github.connected ? account : null });
    return client;
  });
  const [api] = useState(() => {
    const state = { ...fakeState(made.page), ...structuredClone(made.state ?? {}) };
    if (id === "many") state.files = { ...state.files, files: odd(), moreFiles: { count: 40, additions: 900, deletions: 12 } };
    return createFakePullApi(state);
  });
  return (
    <QueryClientProvider client={client}>
      <PullApiContext value={api}>
        <div className="flex h-screen flex-col bg-background">
          {query.get("show") === "review" ? (
            <ReviewScene many={odd} />
          ) : (
            <ReadChange
              detailed={query.has("detailed")}
              work={made.work ? { runId: "run-1", agent: "Otterflo", words: { state: "working", text: "Otterflo is still working on this" }, helpers: 0, onStop: nothing, onAnswer: nothing, stopping: false, ...made.work } : null}
            />
          )}
        </div>
      </PullApiContext>
    </QueryClientProvider>
  );
}

const HERE = { ...WHERE };

function ReadChange({ detailed, work }: { detailed: boolean; work: AtWork | null }) {
  const { api, page, files, threads, drafts } = usePull(HERE);
  if (!page.data) return null;
  return (
    <PullScope value={{ api, where: HERE, page: page.data, now: NOW }}>
      <DraftsProvider drafts={drafts}>
        <DrawnChange page={page.data} files={{ data: files.data, error: files.isError ? errorText(files.error) : null, retry: () => void files.refetch() }} threads={threads.data} detailed={detailed} work={work} />
      </DraftsProvider>
    </PullScope>
  );
}

function DrawnChange({ page, files, threads, detailed, work }: Pick<React.ComponentProps<typeof ChangeDocument>, "files" | "threads"> & { page: PullPage; detailed: boolean; work: AtWork | null }) {
  const acts = useChangeActs();
  const [open, setOpen] = useState<ChangeOpen>(NOTHING_OPEN);
  const change = (next: Partial<ChangeOpen>) => setOpen((before) => ({ ...before, ...next }));
  const view = changeView(page, { working: work?.agent ?? null });
  return (
    <>
      <div className="flex h-12 shrink-0 items-center justify-end px-3">
        <ChangeMenu
          acts={acts}
          address={() => page.url}
          onTitle={() => change({ title: true })}
          onAbout={(about) => change({ about })}
          panel={open.panel === view.main?.act || open.panel === view.second?.act ? null : open.panel}
          onPanel={(panel) => change({ panel })}
          onComments={() => change({ comments: "writing" })}
          reviewLink={<a href="/dev/code?show=files" />}
          watch={page.watch ? { on: page.watch.on, onChange: nothing } : null}
          onTakeBack={nothing}
        />
      </div>
      <ChangeDocument
        view={view}
        acts={acts}
        repo={page.repo.split("/").at(-1)!}
        detailed={detailed}
        open={open}
        onOpen={change}
        atWork={work}
        files={files}
        threads={threads}
        loadContext={context}
        loadFile={itself}
        reviewLink={() => <a href="/dev/code?show=files" />}
        taskLink={page.conversation?.taskId ? <a href="/dev/code" /> : undefined}
        returnTo="/dev/code"
      />
    </>
  );
}

// A file's lines ---------------------------------------------------------------------------------------

/** A page that scrolls, as wide as one in the app. */
function Page({ children }: { children: ReactNode }) {
  return (
    <div className="h-screen overflow-y-auto bg-background">
      <div className="@container/page mx-auto flex max-w-[960px] flex-col gap-6 px-[60px] py-9">{children}</div>
    </div>
  );
}

const added = (path: string, count: number, text = (i: number) => `export const value${i} = "${"x".repeat(i % 60)}"; // ${i}`): DiffFile => ({
  path,
  oldPath: null,
  status: "added",
  additions: count,
  deletions: 0,
  binary: false,
  generated: false,
  omitted: null,
  oldSha: null,
  newSha: `sha-${path}`,
  mode: null,
  hunks: [
    {
      oldStart: 0,
      oldLines: 0,
      newStart: 1,
      newLines: count,
      section: null,
      lines: Array.from({ length: count }, (_, i): DiffLine => ({ kind: "add", oldLine: null, newLine: i + 1, text: text(i + 1), noNewline: i === count - 1 })),
    },
  ],
});

const context = async (_file: DiffFile, _side: "LEFT" | "RIGHT", from: number, to: number) => Array.from({ length: to - from + 1 }, (_, i) => rateLimitLine(from + i));

/** One file in its box: whole, its first lines, side by side, and what has no lines to show. */
function OneFile() {
  const [pointed, setPointed] = useState<DiffAnchor | null>(null);
  const rate = TURN_FILES[0]!;
  return (
    <Page>
      <FileDiff file={rate} lines={9} onAsk={setPointed} pointed={pointed} loadContext={context} />
      <FileDiff file={rate} onAsk={setPointed} pointed={pointed} loadContext={context} />
      <FileDiff file={rate} layout="split" colored />
      <FileDiff file={{ ...rate, hunks: [], omitted: "too_large", additions: 12_000 }} loadFile={async () => rate} />
      <FileDiff file={{ ...rate, hunks: [], binary: true }} />
    </Page>
  );
}

function LongFile() {
  const file = useMemo(() => added("src/data.ts", 20_000), []);
  return (
    <Page>
      <h1 className="text-lg font-semibold">A file of 20,000 lines</h1>
      <FileDiff file={file} />
      <p>After it</p>
    </Page>
  );
}

function ManyFiles() {
  const files = useMemo(() => Array.from({ length: 300 }, (_, i) => added(`src/module-${i}/index.ts`, 40 + (i % 60))), []);
  return <AllFiles files={files} />;
}

const nothing = () => undefined;
const NONE_VIEWED = {};
const itself = async (file: DiffFile) => file;

function AllFiles({ files = BRANCH_FILES }: { files?: DiffFile[] }) {
  const [layout, setLayout] = useState<DiffLayout>("unified");
  const [active, setActive] = useState<string | null>(null);
  return (
    <div className="flex h-screen flex-col">
      <button type="button" className="m-3 self-start text-link" onClick={() => setLayout(layout === "unified" ? "split" : "unified")}>
        {layout}
      </button>
      <DiffView files={files} layout={layout} navigation activePath={active} onActivePathChange={setActive} viewed={NONE_VIEWED} onToggleViewed={nothing} loadContext={context} loadFile={itself} onAddComment={nothing} onAsk={nothing} />
    </div>
  );
}

const SCENES: Record<string, () => ReactNode> = {
  change: OneChange,
  branch: BranchScene,
  review: OneChange,
  file: OneFile,
  long: LongFile,
  files: () => <AllFiles />,
  many: ManyFiles,
};
