import { useEffect, useMemo, useState, type ReactNode } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import type { DiffFile } from "@otterflo/diff";
import { Button } from "@otterflo/ui/components/button";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@otterflo/ui/components/dropdown-menu";
import { toast } from "@otterflo/ui/components/sonner";
import { ArrowDown01Icon, ArrowRight02Icon, BubbleChatIcon, GithubIcon, HugeiconsIcon } from "@otterflo/ui/lib/icons";
import { cn } from "@otterflo/ui/lib/utils";
import { restartModel } from "@/lib/effort";
import { useActiveWorkspace } from "@/lib/api/use-workspace";
import { useMeEvent, useMeEventsConnected } from "@/lib/live/me-events";
import { useOpenItem } from "@/shell/use-open-item";
import type { Run } from "@/features/tasks/types";
import { DiffFileTree, DiffStat, DiffView, Segmented, useDiffLayout, type DiffLayout } from "@/features/diff";
import { count } from "@/features/diff/model";
import { taskBranchesQuery, useFixCheck } from "../api";
import { checkFailed, checkPassed, fixClaim } from "../format";
import { GithubLoadError } from "../github-bits";
import type { Check, TaskBranch } from "../types";
import { applyChangesUpdated, changeSetQuery, changesKeys, commitsQuery, turnsQuery, useSetViewed } from "./api";
import { CommitRow, contextLoader, DiffLoadError, DiffLoading, DiffNote, fileLoader, shortAgo, useSeenAfter } from "./shared";
import type { Loaded } from "./changes-panel";
import type { BranchCommits, ChangeSet, Conversation, GithubChangesUpdated, TurnInfo } from "./types";
import { UndoStateLine, UndoTurnButton } from "./undo";
import { undoLine, undone } from "./words";

/*
 * G2: a task's Code tab (contracts/git-changes.md, "Web surfaces"). The branch → base row with its
 * pull request and checks (Fix on a failed one), then Whole branch / By turn / Commits over a file
 * tree with "New to you" dots and the branch's commits, beside the diff. Viewed marks each file for
 * the person; a branch with a pull request gets a comment button that opens its Files tab there.
 */

export function CodeTab({ workspaceId, taskId, latestRun = null }: { workspaceId: string; taskId: string; latestRun?: Run | null }) {
  const branches = useQuery(taskBranchesQuery(workspaceId, taskId));
  const [mountId, setMountId] = useState<string | null>(null);
  if (branches.isPending) return <DiffLoading />;
  if (branches.isError) {
    return (
      <div className="px-6 py-4">
        <GithubLoadError error={branches.error} failedText="The task's branch didn't load." onRetry={() => void branches.refetch()} />
      </div>
    );
  }
  if (branches.data.length === 0) {
    return <div className="flex flex-1 items-center justify-center p-10 text-xs text-muted-foreground">No code yet. When an agent changes a repo for this task, its branch shows here.</div>;
  }
  const branch = branches.data.find((each) => each.mountId === mountId) ?? branches.data[0]!;
  return (
    <CodeTabView
      key={branch.mountId}
      workspaceId={workspaceId}
      taskId={taskId}
      branch={branch}
      branches={branches.data}
      onPickRepo={setMountId}
      latestRun={latestRun}
    />
  );
}

function CodeTabView({
  workspaceId,
  taskId,
  branch,
  branches,
  onPickRepo,
  latestRun,
}: {
  workspaceId: string;
  taskId: string;
  branch: TaskBranch;
  branches: readonly TaskBranch[];
  onPickRepo: (mountId: string) => void;
  latestRun: Run | null;
}) {
  const conversation: Conversation = useMemo(() => ({ kind: "task", taskId, workspaceId }), [taskId, workspaceId]);
  const mountId = branch.mountId;
  const { me } = useActiveWorkspace();
  const queryClient = useQueryClient();
  const live = useMeEventsConnected();
  const opener = useOpenItem();
  const fix = useFixCheck(workspaceId, taskId);
  const [scope, setScope] = useState<CodeScope>("branch");
  const [layout, setLayout] = useDiffLayout();
  const [active, setActive] = useState<string | null>(null);
  const [sha, setSha] = useState<string | null>(null);
  const [picked, setPicked] = useState<{ runId: string; turn: number } | null>(null);
  const viewed = useSetViewed(conversation, mountId);

  useMeEvent<GithubChangesUpdated>("github.changes.updated", (event) => {
    if (event.mountId === mountId && event.taskId === taskId) applyChangesUpdated(queryClient, event);
  });
  useEffect(() => {
    if (live) void queryClient.invalidateQueries({ queryKey: changesKeys.branch(conversation, mountId) });
  }, [live]); // eslint-disable-line react-hooks/exhaustive-deps

  const poll = { poll: !live };
  const branchSet = useQuery({ ...changeSetQuery(conversation, mountId, { scope: "branch" }, poll), enabled: scope === "branch" });
  const commits = useQuery(commitsQuery(conversation, mountId, poll));
  const turns = useQuery({ ...turnsQuery(conversation, mountId, poll), enabled: scope === "turns" });
  const turn = picked ?? (turns.data?.turns[0] ? { runId: turns.data.turns[0].runId, turn: turns.data.turns[0].turn } : null);
  const turnSet = useQuery({
    ...changeSetQuery(conversation, mountId, { scope: "turn", runId: turn?.runId ?? "", turn: turn?.turn ?? 0 }, poll),
    enabled: scope === "turns" && Boolean(turn),
  });
  const commitSha = sha ?? commits.data?.commits[0]?.sha ?? null;
  const commitSet = useQuery({ ...changeSetQuery(conversation, mountId, { scope: "commits", sha: commitSha ?? "" }, poll), enabled: scope === "commits" && Boolean(commitSha) });

  const shown = scope === "branch" ? branchSet : scope === "turns" ? turnSet : commitSet;
  const set = shown.data ?? null;
  useSeenAfter(mountId, set?.branch, set?.head.sha, Boolean(set));
  const query =
    scope === "branch" ? ({ scope: "branch" } as const) : scope === "turns" ? ({ scope: "turn", runId: turn?.runId ?? "", turn: turn?.turn ?? 0 } as const) : ({ scope: "commits", sha: commitSha ?? "" } as const);
  const loadContext = useMemo(() => (set ? contextLoader(queryClient, workspaceId, set) : undefined), [queryClient, workspaceId, set]);
  const loadFile = useMemo(() => (set ? fileLoader(conversation, set, query) : undefined), [set, conversation, query.scope, commitSha, turn?.runId, turn?.turn]); // eslint-disable-line react-hooks/exhaustive-deps

  return (
    <CodeTabScreen
      branch={branch}
      branches={branches}
      onPickRepo={onPickRepo}
      scope={scope}
      onScope={(next) => {
        setScope(next);
        setActive(null);
      }}
      layout={layout}
      onLayout={setLayout}
      set={{ data: set, error: shown.isError ? shown.error : null, retry: () => void shown.refetch() }}
      commits={{ data: commits.data ?? null, error: commits.isError ? commits.error : null, retry: () => void commits.refetch() }}
      turns={turns.data?.turns ?? null}
      turnsError={turns.isError ? turns.error : null}
      pickedTurn={turn}
      onPickTurn={(next) => {
        setPicked(next);
        setActive(null);
      }}
      commitSha={commitSha}
      onPickCommit={(next) => {
        setSha(next);
        setScope("commits");
        setActive(null);
      }}
      active={active}
      onActive={setActive}
      viewerId={me.user.id}
      onToggleViewed={(path, next) => {
        if (!set) return;
        const file = set.files.find((each) => each.path === path);
        viewed.mutate(
          { branch: set.branch, path, viewed: next, blobSha: file ? (file.status === "deleted" ? file.oldSha : file.newSha) : null },
          { onError: (error) => toast.error("Couldn't mark it viewed", { description: error.message }) },
        );
      }}
      onOpenPull={(number, path) => opener.open({ kind: "pull", mountId, number, repo: branch.repo, ...(path ? { tab: "files" as const, path } : {}) })}
      onFix={
        latestRun
          ? (check) => {
              const claim = fixClaim(check, branch);
              if (!claim) return;
              fix.mutate(
                { agent: latestRun.agent.id, ...restartModel(latestRun), fixesCheck: claim },
                {
                  onSuccess: () => toast.success(`${latestRun.agent.name} is fixing ${check.name}`),
                  onError: (error) => toast.error("Couldn't start the fix", { description: error.message }),
                },
              );
            }
          : undefined
      }
      fixing={fix.isPending}
      loadContext={loadContext}
      loadFile={loadFile}
    />
  );
}

export type CodeScope = "branch" | "turns" | "commits";

export interface CodeTabScreenProps {
  branch: TaskBranch;
  branches: readonly TaskBranch[];
  onPickRepo: (mountId: string) => void;
  scope: CodeScope;
  onScope: (scope: CodeScope) => void;
  layout: DiffLayout;
  onLayout: (layout: DiffLayout) => void;
  set: Loaded<ChangeSet>;
  commits: Loaded<BranchCommits>;
  turns: readonly TurnInfo[] | null;
  turnsError: unknown;
  pickedTurn: { runId: string; turn: number } | null;
  onPickTurn: (turn: { runId: string; turn: number }) => void;
  commitSha: string | null;
  onPickCommit: (sha: string) => void;
  active: string | null;
  onActive: (path: string | null) => void;
  viewerId: string;
  onToggleViewed: (path: string, viewed: boolean) => void;
  /** Opens the pull request page, at a file's place in its Files tab when given. */
  onOpenPull: (number: number, path?: string) => void;
  /** "Fix the failing check": with the task's latest run's agent and model. */
  onFix?: (check: Check) => void;
  fixing?: boolean;
  loadContext?: (file: DiffFile, side: "LEFT" | "RIGHT", from: number, to: number) => Promise<string[]>;
  loadFile?: (file: DiffFile) => Promise<DiffFile>;
}

export function CodeTabScreen(props: CodeTabScreenProps) {
  const { branch, branches, scope, layout, commits, viewerId } = props;
  const set = props.set.data;
  const mountId = branch.mountId;
  const newToYou = useMemo(() => new Set(set?.viewer.newToYou ?? []), [set]);
  const pull = branch.pullRequest;
  const fileActions = pull
    ? (file: DiffFile) => (
        <Button variant="ghost" size="icon" aria-label={`Comment on ${file.path} in #${pull.number}`} title={`Comment in #${pull.number}`} onClick={() => props.onOpenPull(pull.number, file.path)}>
          <HugeiconsIcon icon={BubbleChatIcon} strokeWidth={1.6} aria-hidden />
        </Button>
      )
    : undefined;
  const totalCommits = commits.data?.total ?? branch.commitsAhead ?? null;
  const turnInfo = set?.scope === "turn" ? set.turn : null;

  return (
    <div className="flex min-h-0 min-w-0 flex-1 flex-col" data-slot="code-tab">
      <BranchRow branch={branch} branches={branches} onPickRepo={props.onPickRepo} onOpenPull={(number) => props.onOpenPull(number)} onFix={pull ? props.onFix : undefined} fixing={props.fixing ?? false} />
      <div className="flex h-11 shrink-0 items-center gap-3 border-y border-border bg-sidebar px-4">
        <Segmented
          label="What to show"
          value={scope}
          onChange={props.onScope}
          options={[
            { value: "branch", label: "Whole branch" },
            { value: "turns", label: "By turn" },
            { value: "commits", label: "Commits" },
          ]}
        />
        <span className="truncate text-xs text-muted-foreground">
          vs {branch.baseBranch}
          {totalCommits !== null ? ` · ${count(totalCommits)} ${totalCommits === 1 ? "commit" : "commits"}` : ""}
        </span>
        <span className="flex-1" />
        {set ? (
          <span className="flex shrink-0 items-center gap-2">
            <span className="text-xs text-muted-foreground">
              {count(set.stats.files)} {set.stats.files === 1 ? "file" : "files"}
            </span>
            <DiffStat additions={set.stats.additions} deletions={set.stats.deletions} size="md" className="gap-2" />
          </span>
        ) : null}
        <Segmented
          label="Layout"
          size="sm"
          value={layout}
          onChange={props.onLayout}
          options={[
            { value: "unified", label: "Unified" },
            { value: "split", label: "Split" },
          ]}
        />
      </div>
      <div className="flex min-h-0 flex-1">
        <aside className="flex w-64 shrink-0 flex-col overflow-y-auto border-r border-border px-2 pt-1 pb-4" aria-label={scope === "turns" ? "Turns" : "Files and commits"}>
          {scope === "turns" ? (
            <TurnList turns={props.turns} error={props.turnsError} picked={props.pickedTurn} onPick={props.onPickTurn} viewerId={viewerId} repo={branch.repo} mountId={mountId} />
          ) : (
            <>
              {scope === "branch" ? (
                <>
                  <SectionHead label="Files" count={set ? set.files.length : null}>
                    <span className="flex items-center gap-[5px]">
                      <span aria-hidden className="size-1.5 rounded-[3px] bg-primary" />
                      <span className="text-[12px] leading-4 text-muted-foreground">New to you</span>
                    </span>
                  </SectionHead>
                  {set ? <DiffFileTree files={set.files} variant="tree" activePath={props.active ?? set.files[0]?.path ?? null} onSelect={props.onActive} newToYou={newToYou} viewed={set.viewer.viewed} /> : null}
                </>
              ) : null}
              <div className={cn("flex flex-col gap-px", scope === "branch" && "mt-3.5 border-t border-border pt-1.5")}>
                <SectionHead label="Commits" count={commits.data ? commits.data.total : null} />
                {commits.error ? <p className="px-2 text-[12px] text-muted-foreground">The commits didn't load.</p> : null}
                {(commits.data?.commits ?? []).map((commit) => (
                  <CommitRow key={commit.sha} commit={commit} selected={scope === "commits" && commit.sha === props.commitSha} onSelect={() => props.onPickCommit(commit.sha)} />
                ))}
              </div>
            </>
          )}
        </aside>
        <div className="flex min-w-0 flex-1 flex-col">
          {turnInfo && set ? <TurnBar info={turnInfo} set={set} viewerId={viewerId} /> : null}
          {scope === "commits" && set?.commit ? (
            <DiffNote>
              <span className="text-foreground">{set.commit.subject}</span> · <span className="font-mono">{set.commit.sha.slice(0, 7)}</span>
            </DiffNote>
          ) : null}
          {set && !set.pushed ? <DiffNote>Includes changes not on GitHub yet</DiffNote> : null}
          {props.set.error ? (
            <DiffLoadError error={props.set.error} onRetry={props.set.retry} />
          ) : !set ? (
            scope === "turns" && props.turns?.length === 0 ? <div className="flex flex-1 items-center justify-center p-8 text-xs text-muted-foreground">No turns kept for this branch</div> : <DiffLoading />
          ) : (
            <DiffView
              files={set.files}
              layout={layout}
              navigation
              activePath={props.active}
              onActivePathChange={props.onActive}
              viewed={set.viewer.viewed}
              newToYou={newToYou}
              onToggleViewed={props.onToggleViewed}
              fileActions={fileActions}
              loadContext={props.loadContext}
              loadFile={props.loadFile}
            />
          )}
        </div>
      </div>
    </div>
  );
}

function SectionHead({ label, count: number, children }: { label: string; count: number | null; children?: ReactNode }) {
  return (
    <div className="flex h-8 shrink-0 items-end gap-1.5 pr-1.5 pb-1.5 pl-2">
      <span className="text-[12px] leading-4 font-medium text-muted-foreground">{label}</span>
      <span className="flex-1 text-[12px] leading-4 text-[#8A93A6]">{number ?? ""}</span>
      {children}
    </div>
  );
}

// --- the branch → base row --------------------------------------------------------------------------

const PULL_CHIP: Record<"open" | "closed" | "merged" | "draft", { label: string; tone: string }> = {
  open: { label: "Open", tone: "bg-[#E6F4EA] text-success dark:bg-success/15" },
  draft: { label: "Draft", tone: "bg-muted text-muted-foreground" },
  closed: { label: "Closed", tone: "bg-destructive/10 text-destructive" },
  merged: { label: "Merged", tone: "bg-[#8250df]/10 text-[#8250df]" },
};

function BranchRow({
  branch,
  branches,
  onPickRepo,
  onOpenPull,
  onFix,
  fixing,
}: {
  branch: TaskBranch;
  branches: readonly TaskBranch[];
  onPickRepo: (mountId: string) => void;
  onOpenPull: (number: number) => void;
  onFix?: (check: Check) => void;
  fixing: boolean;
}) {
  const pull = branch.pullRequest;
  const checks = branch.checks ?? [];
  const passed = checks.filter(checkPassed).length;
  const failed = checks.filter(checkFailed);
  const running = checks.filter((check) => check.status !== "completed").length;
  const chip = pull ? PULL_CHIP[pull.draft && pull.state === "open" ? "draft" : pull.state] : null;
  return (
    <div className="flex h-[52px] shrink-0 items-center gap-3.5 px-6 text-[12px] leading-4" data-slot="code-branch-row">
      <span className="flex min-w-0 items-center gap-2">
        <svg viewBox="0 0 24 24" aria-hidden className="size-4 shrink-0 text-muted-foreground">
          <path d="M6 3v12M18 9a9 9 0 0 1-9 9" fill="none" stroke="currentColor" strokeWidth={1.7} strokeLinecap="round" strokeLinejoin="round" />
          <circle cx="18" cy="6" r="3" fill="none" stroke="currentColor" strokeWidth={1.7} />
          <circle cx="6" cy="18" r="3" fill="none" stroke="currentColor" strokeWidth={1.7} />
        </svg>
        <span className="flex h-6 min-w-0 items-center truncate rounded-[6px] bg-tint px-[7px] text-xs font-medium text-[#144CA8] dark:text-tint-foreground">{branch.branch}</span>
        <HugeiconsIcon icon={ArrowRight02Icon} strokeWidth={1.8} aria-hidden className="size-3.5 shrink-0 text-muted-foreground" />
        <span className="flex h-6 shrink-0 items-center rounded-[6px] bg-muted px-[7px] text-xs font-medium text-foreground">{branch.baseBranch}</span>
      </span>
      {branches.length > 1 ? (
        <DropdownMenu>
          <DropdownMenuTrigger render={<Button variant="ghost" size="sm" aria-label="Pick a repo" />}>
            {branch.repo}
            <HugeiconsIcon icon={ArrowDown01Icon} strokeWidth={2} data-icon="inline-end" aria-hidden />
          </DropdownMenuTrigger>
          <DropdownMenuContent align="start">
            {branches.map((other) => (
              <DropdownMenuItem key={other.mountId} onClick={() => onPickRepo(other.mountId)}>
                {other.repo}
              </DropdownMenuItem>
            ))}
          </DropdownMenuContent>
        </DropdownMenu>
      ) : null}
      {pull && chip ? (
        <>
          <span aria-hidden className="h-[18px] w-px shrink-0 bg-border" />
          <button type="button" onClick={() => onOpenPull(pull.number)} className="flex shrink-0 items-center gap-2 rounded-[6px] outline-none hover:underline focus-visible:underline">
            <HugeiconsIcon icon={GithubIcon} strokeWidth={1.5} aria-hidden className="size-[15px]" />
            <span className="text-xs font-medium text-foreground">Pull request #{pull.number}</span>
            <span className={cn("flex h-[22px] items-center rounded-full px-2 text-[12px] leading-4 font-medium", chip.tone)}>{chip.label}</span>
          </button>
        </>
      ) : null}
      {checks.length > 0 ? (
        <>
          <span aria-hidden className="h-[18px] w-px shrink-0 bg-border" />
          <span className="flex shrink-0 items-center gap-1.5">
            {passed > 0 ? (
              <span className="flex h-6 items-center gap-[5px] rounded-[7px] border border-border pr-2 pl-1.5 text-[12px] leading-4 font-medium text-foreground">
                <CheckIcon tone="passed" />
                {passed} passed
              </span>
            ) : null}
            {running > 0 ? <span className="flex h-6 items-center gap-[5px] rounded-[7px] border border-border pr-2 pl-1.5 text-[12px] leading-4 font-medium text-warning">{running} running</span> : null}
            {failed.length > 0 ? (
              <span className="flex h-6 items-center gap-[5px] rounded-[7px] border border-[#F4C7C9] bg-[#FDF2F2] pr-1 pl-1.5 text-[12px] leading-4 font-medium text-destructive dark:border-destructive/40 dark:bg-destructive/10">
                <CheckIcon tone="failed" />
                {failed.length} failed
                {onFix ? (
                  <button
                    type="button"
                    disabled={fixing}
                    onClick={() => onFix(failed[0]!)}
                    title={`Fix ${failed[0]!.name}`}
                    className="flex h-[18px] items-center rounded-[5px] border border-[#F4C7C9] bg-background px-1.5 font-semibold text-primary outline-none hover:bg-accent focus-visible:bg-accent disabled:opacity-60 dark:border-destructive/40"
                  >
                    Fix
                  </button>
                ) : null}
              </span>
            ) : null}
          </span>
        </>
      ) : null}
    </div>
  );
}

function CheckIcon({ tone }: { tone: "passed" | "failed" }) {
  return (
    <svg viewBox="0 0 24 24" aria-hidden className={cn("size-[13px] shrink-0", tone === "passed" ? "text-success" : "text-destructive")}>
      <circle cx="12" cy="12" r="9" fill="none" stroke="currentColor" strokeWidth={2} />
      {tone === "passed" ? (
        <path d="M8 12.2l2.7 2.7L16 9.5" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" />
      ) : (
        <path d="M9 9l6 6M15 9l-6 6" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" />
      )}
    </svg>
  );
}

// --- By turn --------------------------------------------------------------------------------------

function TurnList({
  turns,
  error,
  picked,
  onPick,
  viewerId,
  repo,
  mountId,
}: {
  turns: readonly TurnInfo[] | null;
  error: unknown;
  picked: { runId: string; turn: number } | null;
  onPick: (turn: { runId: string; turn: number }) => void;
  viewerId: string;
  repo: string;
  mountId: string;
}) {
  const now = new Date();
  if (error) return <p className="px-2 pt-3 text-[12px] text-muted-foreground">The turns didn't load.</p>;
  if (!turns) return null;
  return (
    <div className="flex flex-col gap-px">
      <SectionHead label="Turns" count={turns.length} />
      {turns.map((info) => {
        const selected = picked?.runId === info.runId && picked.turn === info.turn;
        const gone = undone(info.undo);
        return (
          <button
            key={`${info.runId}:${info.turn}`}
            type="button"
            aria-current={selected ? "true" : undefined}
            onClick={() => onPick({ runId: info.runId, turn: info.turn })}
            className={cn("flex w-full flex-col gap-0.5 rounded-[6px] py-[7px] pr-1.5 pl-2 text-left outline-none", selected ? "bg-tint" : "hover:bg-accent focus-visible:bg-accent")}
          >
            <span className={cn("truncate text-xs", selected ? "text-primary" : gone ? "text-muted-foreground" : "text-foreground")}>{info.title || "A turn"}</span>
            <span className="flex min-w-0 items-center gap-1.5 text-[12px] leading-4 text-muted-foreground">
              <span className="min-w-0 truncate">
                {info.agent.name} for {info.person.userId === viewerId ? "you" : (info.person.name.split(/\s+/)[0] ?? info.person.name)} · {shortAgo(info.at, now)}
              </span>
            </span>
            {/* In words only: the row is a button, and the line's own buttons and link wait in the diff's bar. */}
            {info.undo ? (
              <span className={cn("truncate text-[12px] leading-4", info.undo.state === "conflict" || info.undo.state === "failed" ? "text-destructive" : "text-muted-foreground")}>
                {undoLine(info.undo)}
              </span>
            ) : null}
          </button>
        );
      })}
    </div>
  );
}

/** Above a turn's diff in By turn: its title, and Undo this turn (disabled with why for anyone but its person). */
function TurnBar({ info, set, viewerId }: { info: TurnInfo; set: ChangeSet; viewerId: string }) {
  const target = { runId: info.runId, turn: info.turn, mountId: set.mountId, repo: set.repo, branch: set.branch, files: set.stats.files };
  return (
    <div className="flex min-h-10 shrink-0 flex-wrap items-center gap-x-3 gap-y-1 border-b border-border px-4 py-1.5">
      <span className="min-w-0 flex-1 truncate text-xs text-foreground">{info.title || "A turn"}</span>
      {info.undo ? (
        <UndoStateLine undo={info.undo} target={target} canAct={info.person.userId === viewerId} />
      ) : (
        <UndoTurnButton target={target} ability={info.canUndo} />
      )}
    </div>
  );
}

/** The Code tab's count in the task's tabs: the branch's files, once one is read. */
export function useCodeTabCount(workspaceId: string, taskId: string): number | null {
  const branches = useQuery(taskBranchesQuery(workspaceId, taskId));
  const first = branches.data?.[0];
  const set = useQuery({
    ...changeSetQuery({ kind: "task", taskId, workspaceId }, first?.mountId ?? "", { scope: "branch" }),
    enabled: Boolean(first),
  });
  return set.data ? set.data.stats.files : null;
}
