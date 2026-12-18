import { Fragment, useMemo, useState, type ReactNode } from "react";
import { useQuery } from "@tanstack/react-query";
import { Link, useNavigate, useSearch } from "@tanstack/react-router";
import { Button, buttonVariants } from "@otterflo/ui/components/button";
import { FileTab } from "@otterflo/ui/components/file-tabs";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@otterflo/ui/components/dropdown-menu";
import { Popover, PopoverContent, PopoverTrigger } from "@otterflo/ui/components/popover";
import { Skeleton } from "@otterflo/ui/components/skeleton";
import { Spinner } from "@otterflo/ui/components/spinner";
import { Tabs, TabsList, TabsTrigger } from "@otterflo/ui/components/tabs";
import { TreeRow } from "@otterflo/ui/components/tree";
import {
  ArrowDown01Icon,
  ArrowRight01Icon,
  BubbleChatIcon,
  CheckmarkCircle02Icon,
  CircleIcon,
  CodeIcon,
  GitBranchIcon,
  GithubIcon,
  GitPullRequestIcon,
  HugeiconsIcon,
  MoreHorizontalIcon,
  Search01Icon,
  Tick02Icon,
} from "@otterflo/ui/lib/icons";
import { cn } from "@otterflo/ui/lib/utils";
import { useActiveWorkspace } from "@/lib/api/use-workspace";
import { at } from "@/lib/links";
import { Markdown } from "@/lib/markdown";
import { isPlainClick } from "@/lib/markdown/app-links";
import { useTreeState } from "@/lib/storage/workspace-storage";
import { nodeAtPath, type TreeNode } from "@/lib/tree/tree-state";
import { Breadcrumb } from "@/features/files/editor/file-bar";
import { FileIcon, FolderIcon, TeamFolderSquare } from "@/features/files/file-icon";
import { filesStore, useFilesState } from "@/features/files/files-store";
import { useTeamsByRoot } from "@/features/files/use-teams";
import { branchesQuery, fileQuery, isNotBuilt, isUnavailable, mountsQuery, pullsQuery, treeQuery } from "./api";
import { baseName, chatBranchName, codeTabId, commitDate, disconnectedText, madeByText, parseCodeTab, pathParts, plural, taskIdFromBranch } from "./format";
import { ChecksState, ExternalMark, MadeByLabel, RepoChip, RepoFolderIcon, TaskIdChip } from "./github-bits";
import { highlight } from "./highlight";
import type { RepoBranch, RepoEntry, RepoMount, RepoPull } from "./types";
import { usePreviewTabs } from "@/features/files/preview-tabs";
import { DEFAULT_PULL_FILTERS, pullListQuery } from "./pull-list/api";
import { countText } from "./pull-list/format";
import { PullListTab } from "./pull-list/pull-list-tab";
import type { PullListFilters } from "./pull-list/types";
import { repoTabOf, repoTabs, tabSearch, type RepoTab } from "./repo-tabs";
import { useOpenItem } from "@/shell/use-open-item";
import { gitPreview } from "./git-preview";

const repoUrl = (mount: RepoMount, ref?: string | null) =>
  ref && ref !== mount.defaultBranch ? `https://github.com/${mount.repo}/tree/${encodeURIComponent(ref)}` : `https://github.com/${mount.repo}`;

/** A read that failed for a reason worth showing: not "GitHub is off" or "the API doesn't have it yet". */
function shownError(error: unknown): boolean {
  return Boolean(error) && !isUnavailable(error) && !isNotBuilt(error);
}

/** A mount made in the last ten minutes: its tab says the files are on their way (W113d). */
export function isNewMount(mount: RepoMount, now: Date = new Date()): boolean {
  return Boolean(mount.createdAt) && now.getTime() - new Date(mount.createdAt!).getTime() < 10 * 60_000;
}

// --- the bar under the tabs (W113d, W114a, W114b) -------------------------------------------------

/** "acme/web · git keeps this folder", then the branch menu and ⋯: the right of the path bar. */
export function RepoBarTrailing({ mount, branch, onBranch }: { mount: RepoMount; branch: string; onBranch: (branch: string) => void }) {
  return (
    <>
      <span className="flex items-center gap-1.5 text-xs text-muted-foreground">
        <span className="flex size-4 items-center justify-center rounded-[4px] bg-[#0d1117] text-white">
          <HugeiconsIcon icon={GithubIcon} strokeWidth={1.75} aria-hidden className="size-3" />
        </span>
        {mount.repo} · git keeps this folder
      </span>
      <BranchMenu mount={mount} current={branch} onPick={onBranch} />
      <a href={repoUrl(mount, branch)} target="_blank" rel="noreferrer" aria-label="Open this repo on GitHub" className={buttonVariants({ variant: "ghost", size: "icon-sm" })}>
        <HugeiconsIcon icon={MoreHorizontalIcon} strokeWidth={1.5} />
      </a>
    </>
  );
}

/** W114b's branch menu: the repo's branches, which task made each, and its pull request. */
export function BranchMenu({ mount, current, onPick }: { mount: RepoMount; current: string; onPick: (ref: string) => void }) {
  const { workspace } = useActiveWorkspace();
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const branches = useQuery({ ...branchesQuery(workspace.id, mount.id), enabled: open });
  const rows = branchRows(branches.data, mount, current).filter((branch) => branch.name.toLowerCase().includes(query.trim().toLowerCase()));
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger render={<Button variant="outline" size="sm" className="max-w-72" aria-label={`Branch: ${current}`} />}>
        <HugeiconsIcon icon={GitBranchIcon} strokeWidth={1.75} data-icon="inline-start" aria-hidden />
        <span className="truncate">{current}</span>
        <HugeiconsIcon icon={ArrowDown01Icon} strokeWidth={1.75} data-icon="inline-end" aria-hidden className="text-muted-foreground" />
      </PopoverTrigger>
      <PopoverContent align="end" className="w-[358px] gap-0 p-0">
        <div className="flex h-10 items-center gap-2 border-b border-border px-3">
          <HugeiconsIcon icon={Search01Icon} strokeWidth={1.75} aria-hidden className="size-4 text-muted-foreground" />
          <input
            autoFocus
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            placeholder="Find a branch"
            aria-label="Find a branch"
            className="h-8 min-w-0 flex-1 bg-transparent text-sm outline-none placeholder:text-muted-foreground"
          />
        </div>
        <div className="flex flex-col p-1.5">
          <div className="px-2 pt-1.5 pb-1 text-xs text-muted-foreground">Branches in {mount.repo}</div>
          {branches.isPending && open ? (
            <div className="flex h-10 items-center px-2">
              <Spinner className="size-3.5 text-muted-foreground" />
            </div>
          ) : null}
          {rows.map((branch) => (
            <button
              key={branch.name}
              type="button"
              onClick={() => {
                onPick(branch.name);
                setOpen(false);
              }}
              className={cn(
                "flex min-h-8 items-start gap-2.5 rounded-md px-2 py-1.5 text-left outline-none hover:bg-accent focus-visible:bg-accent",
                branch.name === current && "bg-accent",
              )}
            >
              <HugeiconsIcon icon={GitBranchIcon} strokeWidth={1.75} aria-hidden className="mt-0.5 size-3.5 shrink-0 text-muted-foreground" />
              <span className="flex min-w-0 flex-1 flex-col gap-0.5">
                <span className="truncate text-xs text-foreground">{branch.name}</span>
                <BranchNote branch={branch} />
              </span>
              {branch.default ? <span className="shrink-0 text-xs text-muted-foreground">Default</span> : null}
              {branch.name === current && !branch.default ? (
                <HugeiconsIcon icon={Tick02Icon} strokeWidth={2} aria-hidden className="mt-1 size-3.5 shrink-0 text-tint-foreground" />
              ) : null}
            </button>
          ))}
        </div>
        <div className="flex items-start gap-2 border-t border-border px-3.5 py-2.5 text-xs text-muted-foreground">
          <HugeiconsIcon icon={CheckmarkCircle02Icon} strokeWidth={1.5} aria-hidden className="mt-px size-3.5 shrink-0" />
          New branches come from tasks. Start a task to change code.
        </div>
      </PopoverContent>
    </Popover>
  );
}

/** The menu's rows: what the API lists, else the default branch and the one in view. */
export function branchRows(branches: readonly RepoBranch[] | undefined, mount: RepoMount, current: string): RepoBranch[] {
  if (branches && branches.length > 0) return [...branches];
  const base = mount.defaultBranch ?? "main";
  const rows: RepoBranch[] = [{ name: base, default: true, task: null, pullRequest: null }];
  if (current !== base) rows.push({ name: current, default: false, task: null, pullRequest: null });
  return rows;
}

/** "ENG-12 · pull request #482", "ENG-15 · waiting for your OK to push", "Sam Taylor · pull request #479". */
export function branchNote(branch: RepoBranch): { text: string; waiting: boolean } | null {
  if (branch.default) return null;
  const who = branch.task?.id ?? taskIdFromBranch(branch.name) ?? (branch.by ? madeByText(branch.by) : null);
  const what = branch.waitingPush ? "waiting for your OK to push" : branch.pullRequest ? `pull request #${branch.pullRequest.number}` : null;
  const parts = [who, what].filter(Boolean);
  return parts.length ? { text: parts.join(" · "), waiting: Boolean(branch.waitingPush) } : null;
}

function BranchNote({ branch }: { branch: RepoBranch }) {
  const note = branchNote(branch);
  if (!note) return null;
  return <span className={cn("truncate text-xs", note.waiting ? "text-warning" : "text-muted-foreground")}>{note.text}</span>;
}

// --- the repo folder's tab (W113d, W114a; tabs G9, G12) -------------------------------------------

/** The tab the address names (`?tab=pulls`), and a way to pick another: a new history entry, so Back works. */
function useRepoTabAddress(): { tab: RepoTab; setTab: (tab: RepoTab) => void } {
  const search = useSearch({ strict: false }) as { tab?: unknown };
  const navigate = useNavigate();
  const tab = repoTabOf(search.tab);
  const setTab = (next: RepoTab) => {
    if (next === tab) return;
    void navigate({ to: ".", search: (previous: Record<string, unknown>) => ({ ...previous, tab: tabSearch(next) }) });
  };
  return { tab, setTab };
}

/**
 * What a repo folder opens to: the repo's header, then its tabs, as GitHub's (G9, G12,
 * contracts/github.md, "The repo page"): Code (the files at a branch, and the README), Pull
 * requests (25 a page, with quick views), Issues (once it ships) and Branches (from tasks and chats).
 */
export function RepoFolderView({
  node,
  mount,
  tab: shownTab,
  onTab,
}: {
  node: TreeNode;
  mount: RepoMount;
  /** The tab to show, in place of the address's (the dev gallery's boards). */
  tab?: RepoTab;
  onTab?: (tab: RepoTab) => void;
}) {
  const { workspace } = useActiveWorkspace();
  const address = useRepoTabAddress();
  const tab = shownTab ?? address.tab;
  const setTab = onTab ?? address.setTab;
  const base = mount.defaultBranch ?? "main";
  const [ref, setRefState] = useState(base);
  // The folder of the repo the file list shows: "" is the top.
  const [dir, setDir] = useState("");
  // The Pull requests tab's filters stay while the person moves between tabs.
  const [pullFilters, setPullFilters] = useState<PullListFilters>(DEFAULT_PULL_FILTERS);
  const setRef = (next: string) => {
    setRefState(next);
    setDir("");
  };
  const store = filesStore(workspace.id);
  const tree = useQuery(treeQuery(workspace.id, mount.id, ref, dir));
  // The list with no filters: the tab's count, read as the page opens, so the tab opens at once.
  const pullCount = useQuery({ ...pullListQuery(workspace.id, mount.id, DEFAULT_PULL_FILTERS), enabled: mount.status !== "disconnected" });
  // A server from before the list (404): the tab shows the open pull requests as the page did.
  const legacyPulls = isNotBuilt(pullCount.error);
  const pulls = useQuery({ ...pullsQuery(workspace.id, mount.id), enabled: legacyPulls });
  const branches = useQuery(branchesQuery(workspace.id, mount.id));
  const fresh = isNewMount(mount) && tree.isPending;
  const madeBranches = (branches.data ?? []).filter((branch) => !branch.default && (branch.task || branch.chat || taskIdFromBranch(branch.name) || chatBranchName(branch.name)));
  const by = mount.createdBy ? `${mount.createdBy.name} added it to Files ${isNewMount(mount) ? "just now" : "on " + commitDate(mount.createdAt)}.` : null;
  const openEntry = (entry: RepoEntry) => {
    if (entry.kind === "file") store.openFile(codeTabId(mount.id, ref, entry.path));
    else setDir(entry.path);
  };
  const pullsCount = pullCount.data?.counts.open ?? (legacyPulls ? pulls.data?.length : undefined) ?? mount.openPullRequests ?? null;
  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <Breadcrumb node={node} className="border-b border-border pr-2 pl-4" trailing={<RepoBarTrailing mount={mount} branch={ref} onBranch={setRef} />} />
      <div className="min-h-0 flex-1 overflow-y-auto">
        <div className="flex flex-col gap-6 px-8 pt-7 pb-4 xl:px-14">
          <header className="flex items-start gap-4">
            <span className="flex size-11 shrink-0 items-center justify-center rounded-xl bg-tint text-tint-foreground">
              <RepoFolderIcon className="size-6" />
            </span>
            <div className="flex min-w-0 flex-1 flex-col gap-1">
              <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1">
                <h1 className="min-w-0 text-2xl font-bold tracking-[-0.02em] break-all text-foreground">{node.name}</h1>
                <RepoChip repo={mount.repo} />
              </div>
              <p className="text-sm text-muted-foreground">{fresh && by ? by : "Changes here go out as branches and pull requests."}</p>
            </div>
            <a href={repoUrl(mount, ref)} target="_blank" rel="noreferrer" className={buttonVariants({ variant: "outline" })}>
              Open on GitHub
              <ExternalMark />
            </a>
          </header>

          {mount.status === "disconnected" ? (
            <p className="rounded-lg border border-border bg-muted px-3.5 py-2.5 text-sm text-muted-foreground">{disconnectedText(mount)}</p>
          ) : null}

          {fresh ? <GettingFiles mount={mount} branch={ref} /> : null}
        </div>

        <RepoTabBar tab={tab} onTab={setTab} pulls={pullsCount} />

        {tab === "pulls" ? (
          legacyPulls ? (
            <div className="flex flex-col gap-2 px-8 pt-6 pb-10 xl:px-14">
              {pulls.data && pulls.data.length > 0 ? <LegacyPulls mount={mount} pulls={pulls.data} /> : <p className="text-sm text-muted-foreground">No open pull requests in {mount.repo}.</p>}
            </div>
          ) : (
            <PullListTab mount={mount} filters={pullFilters} onFilters={setPullFilters} />
          )
        ) : tab === "branches" ? (
          <div className="flex flex-col gap-6 px-8 pt-6 pb-10 xl:px-14">
            {madeBranches.length > 0 ? (
              <Section title="Branches from tasks and chats" aside="Each task or chat that changes code gets its own">
                <div className="grid grid-cols-2 gap-3">
                  {madeBranches.map((branch) => (
                    <BranchCard
                      key={branch.name}
                      branch={branch}
                      onOpen={() => {
                        setRef(branch.name);
                        setTab("code");
                      }}
                    />
                  ))}
                </div>
              </Section>
            ) : branches.isPending ? (
              <Skeleton aria-hidden className="h-24 w-full rounded-xl" />
            ) : (
              <p className="text-sm text-muted-foreground">No branches from tasks or chats yet. A task or a chat that changes code gets its own.</p>
            )}
          </div>
        ) : (
          // The Issues tab renders stream I's RepoIssuesTab here once ISSUES_TAB_READY is on
          // (./repo-tabs.ts, contracts/github-issues.md, "Web"); until then `?tab=issues` is Code.
          <div className="flex flex-col gap-6 px-8 pt-6 pb-10 xl:px-14">
            {tree.data ? (
              <Section
                title={dir ? `${dir} on ${ref}` : `Files on ${ref}`}
                aside={tree.data.lastCommit ? `Last change ${commitDate(tree.data.lastCommit.date).toLowerCase()} by ${tree.data.lastCommit.author}` : undefined}
              >
                <div className="flex flex-col rounded-xl border border-border">
                  {dir ? (
                    <button
                      type="button"
                      onClick={() => setDir(dir.includes("/") ? dir.slice(0, dir.lastIndexOf("/")) : "")}
                      className="flex h-[34px] items-center gap-2.5 border-b border-border px-3.5 text-left text-sm text-muted-foreground outline-none hover:bg-accent focus-visible:bg-accent"
                    >
                      <FolderIcon className="size-4 shrink-0" />
                      ..
                    </button>
                  ) : null}
                  {tree.data.entries.map((entry) => (
                    <button
                      key={entry.path}
                      type="button"
                      onClick={() => openEntry(entry)}
                      className="flex h-[34px] items-center gap-2.5 border-b border-border px-3.5 text-left outline-none last:border-b-0 hover:bg-accent focus-visible:bg-accent"
                    >
                      {entry.kind === "folder" ? <FolderIcon className="size-4 shrink-0 text-muted-foreground" /> : <FileIcon name={entry.name} className="size-4 shrink-0 text-muted-foreground" />}
                      <span className="w-[176px] shrink-0 truncate text-sm text-foreground">{entry.name}</span>
                      <span className="min-w-0 flex-1 truncate text-xs text-muted-foreground">{entry.lastCommit?.message ?? ""}</span>
                      <span className="shrink-0 text-xs text-muted-foreground">{commitDate(entry.lastCommit?.date)}</span>
                    </button>
                  ))}
                </div>
              </Section>
            ) : tree.isPending && !fresh ? (
              <div aria-hidden className="flex flex-col gap-2">
                <Skeleton className="h-3 w-40" />
                <Skeleton className="h-32 w-full rounded-xl" />
              </div>
            ) : shownError(tree.error) ? (
              <p className="text-sm text-destructive">{tree.error?.message}</p>
            ) : null}
            {tree.data ? <Readme mount={mount} refName={ref} entries={tree.data.entries} /> : null}
          </div>
        )}
      </div>
    </div>
  );
}

const TAB_LABEL: Record<RepoTab, string> = { code: "Code", pulls: "Pull requests", issues: "Issues", branches: "Branches" };
const TAB_ICON = { code: CodeIcon, pulls: GitPullRequestIcon, issues: CircleIcon, branches: GitBranchIcon } as const;

/** G9's tab row: Code, Pull requests with its count, (Issues,) Branches; the page's width, a line under it. */
export function RepoTabBar({ tab, onTab, pulls, issues }: { tab: RepoTab; onTab: (tab: RepoTab) => void; pulls: number | null; issues?: number | null }) {
  const counts: Partial<Record<RepoTab, number | null | undefined>> = { pulls, issues };
  return (
    <Tabs value={tab} onValueChange={(value) => onTab(value as RepoTab)}>
      <TabsList variant="line" aria-label="Repo" className="px-8 group-data-horizontal/tabs:h-10 xl:px-14">
        {repoTabs().map((each) => (
          <TabsTrigger key={each} value={each} className="gap-1.5 pt-0.5">
            <HugeiconsIcon icon={TAB_ICON[each]} strokeWidth={1.75} aria-hidden className="size-[15px]" />
            {TAB_LABEL[each]}
            {counts[each] != null ? <span className="text-xs font-normal text-muted-foreground tabular-nums">{countText(counts[each]!)}</span> : null}
          </TabsTrigger>
        ))}
      </TabsList>
    </Tabs>
  );
}

/** A branch a task or a chat made: its name, whose it is, and whether it is pushed. Opens Code at it. */
function BranchCard({ branch, onOpen }: { branch: RepoBranch; onOpen: () => void }) {
  const taskId = branch.task?.id ?? taskIdFromBranch(branch.name);
  return (
    <button
      type="button"
      onClick={onOpen}
      className="flex flex-col gap-2 rounded-xl border border-border px-3.5 py-3 text-left outline-none hover:bg-accent focus-visible:bg-accent"
    >
      <span className="flex items-center gap-1.5 text-xs text-foreground">
        <HugeiconsIcon icon={GitBranchIcon} strokeWidth={1.75} aria-hidden className="size-3.5 shrink-0 text-muted-foreground" />
        <span className="truncate">{branch.name}</span>
      </span>
      <span className="flex min-w-0 items-center gap-2 text-xs">
        {taskId ? (
          <TaskIdChip id={taskId} />
        ) : (
          <span className="inline-flex h-5 max-w-48 min-w-0 shrink-0 items-center gap-1 rounded-sm border border-border px-1.5 font-medium text-foreground">
            <HugeiconsIcon icon={BubbleChatIcon} strokeWidth={1.75} aria-hidden className="size-3 shrink-0 text-muted-foreground" />
            <span className="truncate">{branch.chat?.title || "Chat"}</span>
          </span>
        )}
        {branch.waitingPush ? (
          <span className="flex items-center gap-1.5 text-warning">
            <span aria-hidden className="size-1.5 rounded-full bg-warning" />
            {branch.waitingCommits ? `${plural(branch.waitingCommits, "commit")} wait for your OK to push` : "Waits for your OK to push"}
          </span>
        ) : branch.pullRequest ? (
          <span className="truncate text-muted-foreground">Pushed · pull request #{branch.pullRequest.number}</span>
        ) : (
          <span className="truncate text-muted-foreground">Not pushed yet</span>
        )}
      </span>
    </button>
  );
}

/** The folder's README, under its files, as GitHub shows it: Markdown with the app's renderer. */
function Readme({ mount, refName, entries }: { mount: RepoMount; refName: string; entries: readonly RepoEntry[] }) {
  const { workspace } = useActiveWorkspace();
  const entry = readmeOf(entries);
  const file = useQuery({ ...fileQuery(workspace.id, mount.id, refName, entry?.path ?? ""), enabled: Boolean(entry) });
  if (!entry || !file.data || file.data.text === null) return null;
  const markdown = /\.(md|markdown)$/i.test(entry.name);
  return (
    <section aria-label={entry.name} className="flex flex-col rounded-xl border border-border">
      <div className="flex h-10 items-center gap-2 border-b border-border px-3.5">
        <FileIcon name={entry.name} className="size-4 shrink-0 text-muted-foreground" />
        <h2 className="text-sm font-semibold text-foreground">{entry.name}</h2>
      </div>
      <div className="px-6 py-5">
        {markdown ? <Markdown text={file.data.text} reading /> : <pre className="font-mono text-[12.5px] leading-5 whitespace-pre-wrap text-foreground">{file.data.text}</pre>}
        {file.data.truncated ? <p className="pt-2 text-xs text-muted-foreground">The rest of this file is on GitHub.</p> : null}
      </div>
    </section>
  );
}

/** The README a folder shows: `README.md` first (any case), then `README`, `README.markdown`, `README.txt`. */
export function readmeOf(entries: readonly Pick<RepoEntry, "name" | "kind" | "path">[]): Pick<RepoEntry, "name" | "kind" | "path"> | null {
  const files = entries.filter((entry) => entry.kind === "file");
  for (const name of ["readme.md", "readme", "readme.markdown", "readme.txt"]) {
    const found = files.find((entry) => entry.name.toLowerCase() === name);
    if (found) return found;
  }
  return null;
}

/**
 * A server from before the list (or Otterflo Cloud not passing it through yet): the open pull
 * requests, newest first, as the page listed them, each opening its page as #165 made them.
 */
function LegacyPulls({ mount, pulls }: { mount: RepoMount; pulls: readonly RepoPull[] }) {
  return (
    <div className="flex flex-col rounded-xl border border-border">
      {pulls.map((pull) =>
        gitPreview() ? (
          <OpenPullRow key={pull.number} mount={mount} pull={pull} />
        ) : (
          <a
            key={pull.number}
            href={pull.url}
            target="_blank"
            rel="noreferrer"
            className="flex h-[57px] items-center gap-3 border-b border-border px-3.5 outline-none last:border-b-0 hover:bg-accent focus-visible:bg-accent"
          >
            <PullRowContent pull={pull} />
          </a>
        ),
      )}
    </div>
  );
}

/** The row's words: the mark, the title and number, the branch and who made it, the task, the checks. */
function PullRowContent({ pull }: { pull: RepoPull }) {
  return (
    <>
      <HugeiconsIcon icon={GitPullRequestIcon} strokeWidth={1.5} aria-hidden className="size-4 shrink-0 text-success" />
      <span className="flex min-w-0 flex-1 flex-col gap-0.5">
        <span className="flex items-baseline gap-1.5 text-sm">
          <span className="truncate font-medium text-foreground">{pull.title}</span>
          <span className="shrink-0 text-muted-foreground">#{pull.number}</span>
        </span>
        <span className="flex min-w-0 items-center gap-1.5 text-xs text-muted-foreground">
          <span className="truncate">{pull.branch}</span>
          {pull.by ? (
            <>
              <span aria-hidden>·</span>
              <MadeByLabel by={pull.by} className="text-foreground" />
            </>
          ) : null}
        </span>
      </span>
      {pull.task ? <TaskIdChip id={pull.task.id} className="mr-6" /> : null}
      <ChecksState checks={pull.checks} className="w-36 justify-end" />
    </>
  );
}

/**
 * An open pull request that opens its page in Otterflo (contracts/pull-request-review.md, "Where
 * the page lives"), with Open in GitHub in its ⋯ menu. While the page is built it shows in
 * development only (./git-preview.ts); elsewhere the row still goes to GitHub.
 */
function OpenPullRow({ mount, pull }: { mount: RepoMount; pull: RepoPull }) {
  const opener = useOpenItem();
  const item = { kind: "pull" as const, mountId: mount.id, number: pull.number, repo: mount.repo };
  return (
    <div className="group/pull relative flex h-[57px] items-center border-b border-border last:border-b-0 hover:bg-accent has-focus-visible:bg-accent">
      <a
        href={opener.href(item)}
        onClick={(event) => {
          if (!isPlainClick(event)) return;
          event.preventDefault();
          opener.open(item);
        }}
        className="flex h-full min-w-0 flex-1 items-center gap-3 pr-1 pl-3.5 outline-none"
      >
        <PullRowContent pull={pull} />
      </a>
      <DropdownMenu>
        <DropdownMenuTrigger render={<Button variant="ghost" size="icon-sm" aria-label={`More for #${pull.number}`} className="mr-2.5" />}>
          <HugeiconsIcon icon={MoreHorizontalIcon} strokeWidth={1.75} aria-hidden />
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end">
          <DropdownMenuItem render={<a href={pull.url} target="_blank" rel="noopener noreferrer" />}>
            <HugeiconsIcon icon={GithubIcon} strokeWidth={1.75} aria-hidden />
            Open in GitHub
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
    </div>
  );
}

function Section({ title, count, aside, children }: { title: string; count?: number; aside?: string; children: ReactNode }) {
  return (
    <section aria-label={title} className="flex flex-col gap-2">
      <div className="flex items-baseline gap-2">
        <h2 className="text-sm font-semibold text-foreground">{title}</h2>
        {count !== undefined ? <span className="text-xs text-muted-foreground tabular-nums">{count}</span> : null}
        {aside ? <span className="truncate text-xs text-muted-foreground">{aside}</span> : null}
      </div>
      {children}
    </section>
  );
}

/** W113d: the repo's files on their way, with what is done already. */
function GettingFiles({ mount, branch }: { mount: RepoMount; branch: string }) {
  const { byRoot } = useTeamsByRoot();
  const team = [...byRoot.values()].find((each) => each.id === mount.teamId);
  const steps: Array<{ label: string; state: "done" | "now" | "next" }> = [
    { label: "Folder made", state: "done" },
    { label: `Access set from ${team?.name ?? pathParts(mount.path)[0] ?? "the team"}`, state: "done" },
    { label: `Files on ${branch}`, state: "now" },
    { label: "Added to what agents read", state: "next" },
  ];
  return (
    <section aria-label="Getting the files from GitHub" className="flex flex-col gap-3 rounded-xl border border-border px-5 py-4">
      <div className="flex items-center gap-2.5">
        <Spinner className="size-4 text-tint-foreground" />
        <h2 className="flex-1 text-sm font-semibold text-foreground">Getting the files from GitHub</h2>
      </div>
      <div className="h-1.5 overflow-hidden rounded-full bg-muted">
        <div className="h-full w-2/3 animate-pulse rounded-full bg-primary" />
      </div>
      <ol className="flex flex-wrap items-center gap-x-3 gap-y-2 text-xs">
        {steps.map((step, index) => (
          <Fragment key={step.label}>
            {index > 0 ? <span aria-hidden className="h-px w-6 bg-border" /> : null}
            <li className={cn("flex items-center gap-1.5 whitespace-nowrap", step.state === "now" ? "text-tint-foreground" : step.state === "done" ? "text-foreground" : "text-muted-foreground")}>
              {step.state === "done" ? (
                <HugeiconsIcon icon={Tick02Icon} strokeWidth={2} aria-hidden className="size-3.5 text-success" />
              ) : step.state === "now" ? (
                <span aria-hidden className="flex size-3.5 items-center justify-center rounded-full border border-current">
                  <span className="size-1.5 rounded-full bg-current" />
                </span>
              ) : (
                <span aria-hidden className="size-3.5 rounded-full border border-dashed border-current" />
              )}
              {step.label}
            </li>
          </Fragment>
        ))}
      </ol>
    </section>
  );
}

// --- the repo's files in the tree (W114a, W114b) ---------------------------------------------------

/** An open repo folder's files, at the branch in view, under its row in the tree. */
export function RepoTreeRows({ mount, depth, refName }: { mount: RepoMount; depth: number; refName: string | null }) {
  return <RepoTreeLevel mount={mount} depth={depth} refName={refName} path="" />;
}

function RepoTreeLevel({ mount, depth, refName, path }: { mount: RepoMount; depth: number; refName: string | null; path: string }) {
  const { workspace } = useActiveWorkspace();
  const files = useFilesState(workspace.id);
  const store = filesStore(workspace.id);
  const [previewTabs] = usePreviewTabs();
  const tree = useQuery(treeQuery(workspace.id, mount.id, refName, path));
  const [open, setOpen] = useState<ReadonlySet<string>>(() => new Set());
  if (tree.isPending) return <TreeRow depth={depth} icon={<Spinner className="size-3 text-muted-foreground" />} tabIndex={-1} aria-hidden><span className="text-xs text-muted-foreground">Loading</span></TreeRow>;
  if (!tree.data) return null;
  const ref = refName ?? mount.defaultBranch ?? "main";
  return (
    <>
      {tree.data.entries.map((entry) => {
        const tabId = codeTabId(mount.id, ref, entry.path);
        const expanded = entry.kind === "folder" ? open.has(entry.path) : undefined;
        return (
          <Fragment key={entry.path}>
            <TreeRow
              depth={depth}
              expanded={expanded}
              selected={files.tabs.active === tabId}
              icon={entry.kind === "folder" ? <FolderIcon /> : <FileIcon name={entry.name} />}
              trailing={null}
              tabIndex={-1}
              title={entry.path}
              onToggle={() => setOpen((paths) => toggle(paths, entry.path))}
              // A single click: the preview tab; a double click keeps it.
              onClick={() => (entry.kind === "folder" ? setOpen((paths) => toggle(paths, entry.path)) : store.openFile(tabId, { preview: previewTabs }))}
              onDoubleClick={() => (entry.kind === "file" ? store.keepTab(tabId) : undefined)}
            >
              <span className="truncate">{entry.name}</span>
              {entry.change ? (
                <span className={cn("ml-auto shrink-0 pl-2 text-2xs", entry.change === "added" ? "text-muted-foreground" : "text-warning")}>
                  {entry.change === "added" ? "new" : "edited"}
                </span>
              ) : null}
            </TreeRow>
            {expanded ? <RepoTreeLevel mount={mount} depth={depth + 1} refName={refName} path={entry.path} /> : null}
          </Fragment>
        );
      })}
    </>
  );
}

function toggle(set: ReadonlySet<string>, value: string): ReadonlySet<string> {
  const next = new Set(set);
  if (next.has(value)) next.delete(value);
  else next.add(value);
  return next;
}

// --- a file of the repo at a branch (W114b) ----------------------------------------------------------

/** The tab of a repo's file: its name and the file's mark. */
export function CodeFileTab({
  id,
  active,
  preview = false,
  onKeep,
  onSelect,
  onClose,
}: {
  id: string;
  active: boolean;
  /** The preview tab (italic, the next single click in a tree replaces it). */
  preview?: boolean;
  /** Double-click: the tab sticks. */
  onKeep?: () => void;
  onSelect: () => void;
  onClose: () => void;
}) {
  const tab = parseCodeTab(id);
  const name = tab ? baseName(tab.path) : "File";
  return (
    <FileTab
      active={active}
      preview={preview}
      onDoubleClick={onKeep}
      icon={<FileIcon name={name} />}
      label={name}
      title={tab ? `${tab.path} on ${tab.ref}` : undefined}
      onSelect={onSelect}
      onClose={onClose}
      closeLabel={`Close ${name}`}
    />
  );
}

/** Read-only code at a branch, with the branch in a band when it isn't the default. */
export function RepoCodeView({ id }: { id: string }) {
  const { workspace } = useActiveWorkspace();
  const tab = parseCodeTab(id);
  const mounts = useQuery(mountsQuery(workspace.id));
  const mount = mounts.data?.find((each) => each.id === tab?.mountId) ?? null;
  if (!tab || (!mount && !mounts.isPending)) {
    return <div className="flex flex-1 items-center justify-center text-xs text-muted-foreground">This repo isn't in Files any more.</div>;
  }
  if (!mount) return <div className="flex flex-1 items-center justify-center"><Spinner className="text-muted-foreground" /></div>;
  return <CodeAtBranch key={id} mount={mount} refName={tab.ref} path={tab.path} />;
}

function CodeAtBranch({ mount, refName, path }: { mount: RepoMount; refName: string; path: string }) {
  const { workspace } = useActiveWorkspace();
  const state = useTreeState();
  const store = filesStore(workspace.id);
  const file = useQuery(fileQuery(workspace.id, mount.id, refName, path));
  const branches = useQuery(branchesQuery(workspace.id, mount.id));
  const branch = branches.data?.find((each) => each.name === refName) ?? null;
  const base = mount.defaultBranch ?? "main";
  const lines = useMemo(() => (file.data?.text ?? "").replace(/\n$/, "").split("\n"), [file.data?.text]);
  const added = useMemo(() => new Set(file.data?.addedLines ?? []), [file.data?.addedLines]);
  const parts = pathParts(mount.path).concat(pathParts(path));
  const name = parts.pop() ?? path;
  const switchTo = (ref: string) => {
    store.closeFile(codeTabId(mount.id, refName, path));
    store.openFile(codeTabId(mount.id, ref, path));
  };
  const folder = state.loaded ? (nodeAtPath(state, mount.path) ?? null) : null;
  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div className="flex h-8 shrink-0 items-center gap-1.5 border-b border-border pr-2 pl-4">
        <nav aria-label="File location" className="flex min-w-0 flex-1 items-center gap-1.5">
          <TeamSquareOf mount={mount} />
          {folder ? (
            <Link {...at.file({ id: folder.id, name: folder.name })} className="truncate text-xs text-muted-foreground hover:text-foreground">
              {parts.join(" / ")}
            </Link>
          ) : (
            <span className="truncate text-xs text-muted-foreground">{parts.join(" / ")}</span>
          )}
          <HugeiconsIcon icon={ArrowRight01Icon} strokeWidth={1.75} aria-hidden className="size-3.5 shrink-0 text-muted-foreground" />
          <span className="truncate text-xs font-medium text-foreground">{name}</span>
        </nav>
        <div className="flex shrink-0 items-center gap-2">
          <RepoBarTrailing mount={mount} branch={refName} onBranch={switchTo} />
        </div>
      </div>
      {refName !== base ? (
        <div className="flex shrink-0 items-center gap-3 border-b border-border bg-tint px-5 py-2.5">
          <span className="flex size-7 shrink-0 items-center justify-center rounded-md border border-tint-foreground/20 bg-background text-tint-foreground">
            <HugeiconsIcon icon={GitBranchIcon} strokeWidth={1.75} aria-hidden className="size-4" />
          </span>
          <div className="flex min-w-0 flex-col">
            <span className="truncate text-sm font-medium text-foreground">
              {branch?.task ? `You're looking at the branch for ${branch.task.id} · ${branch.task.title}` : `You're looking at ${refName}`}
            </span>
            <span className="truncate text-xs text-muted-foreground">
              {branch?.ahead ? `${plural(branch.ahead, "commit")} ahead of ${base} · ` : ""}read-only here, changes come from the task's agent or a pull request
            </span>
          </div>
        </div>
      ) : null}
      <div className="min-h-0 flex-1 overflow-auto py-3">
        {file.isPending ? (
          <div aria-hidden className="flex flex-col gap-2 px-6">
            {[60, 48, 0, 72, 64, 40].map((width, index) => <Skeleton key={index} className="h-3" style={{ width: `${width}%` }} />)}
          </div>
        ) : file.data && file.data.text === null ? (
          <p className="px-6 text-sm text-muted-foreground">This file isn't text, so it shows on GitHub only.</p>
        ) : file.data ? (
          <pre className="font-mono text-[12.5px] leading-5" aria-label={`${path} on ${refName}`}>
            {lines.map((line, index) => (
              <div key={index} className={cn("flex border-l-[3px]", added.has(index + 1) ? "border-success/70" : "border-transparent")}>
                <span className="w-12 shrink-0 pr-4 text-right text-muted-foreground select-none">{index + 1}</span>
                <code className="min-w-0 flex-1 whitespace-pre text-foreground">{highlight(line)}</code>
              </div>
            ))}
            {file.data.truncated ? <p className="px-16 pt-2 text-xs text-muted-foreground">The rest of this file is on GitHub.</p> : null}
          </pre>
        ) : (
          <p className="px-6 text-sm text-muted-foreground">
            {shownError(file.error) ? file.error?.message : "This file can't be read here yet. Open it on GitHub."}
          </p>
        )}
      </div>
    </div>
  );
}

function TeamSquareOf({ mount }: { mount: RepoMount }) {
  const { byRoot } = useTeamsByRoot();
  const team = [...byRoot.values()].find((each) => each.id === mount.teamId);
  return <TeamFolderSquare team={team ?? { color: "indigo" }} size={14} />;
}
