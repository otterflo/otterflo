import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Button } from "@otterflo/ui/components/button";
import { Card } from "@otterflo/ui/components/card";
import { toast } from "@otterflo/ui/components/sonner";
import {
  ArrowReloadHorizontalIcon,
  ArrowRight02Icon,
  CancelCircleIcon,
  CodeIcon,
  GitPullRequestIcon,
  HugeiconsIcon,
  Tick02Icon,
  Upload04Icon,
} from "@otterflo/ui/lib/icons";
import { cn } from "@otterflo/ui/lib/utils";
import { AgentLogo } from "@/lib/agents/agent-logo";
import { restartModel } from "@/lib/effort";
import { FolderIcon } from "@/features/files/file-icon";
import { useAnswerApproval } from "@/features/tasks/queries";
import { firstName, timeAgo } from "@/features/tasks/format";
import type { RunApproval, RunView } from "@/features/tasks/run-events";
import type { ApprovalDecision, Run } from "@/features/tasks/types";
import { isNotBuilt, isUnavailable, taskBranchesQuery, useFixCheck, useWatchTaskBranch } from "./api";
import { checkFailed, checkPassed, fixClaim, pathParts, plural, pushedLine, pushQuestion, readGitPush, summarizeChecks } from "./format";
import { BranchChip, ExternalMark, GithubTile, PullChip, WatchToggle } from "./github-bits";
import { GitPushBody, isGitPush } from "./push-body";
import type { Check, GitPushInput, TaskBranch } from "./types";

/** The push waiting for the person in a live run, for one repo. */
export function waitingPush(live: RunView | null | undefined, repo: string): GitPushInput | null {
  for (const approval of live?.approvals ?? []) {
    if (approval.resolved || !isGitPush(approval.tool)) continue;
    const push = readGitPush(approval.input);
    if (push && push.repo.toLowerCase() === repo.toLowerCase()) return push;
  }
  return null;
}

// --- the task's run: the push card (W115a) ---------------------------------------------------------

/** "Push 3 commits and open a pull request?": Push and open ⌘↵, See the changes, Not now ⌘⌫. */
export function GitPushApprovalCard({
  approval,
  run,
  workspaceId,
  branch,
}: {
  approval: RunApproval;
  run: Pick<Run, "agent">;
  workspaceId: string;
  /** The task's branch in this repo, for the base and the pull request. */
  branch: TaskBranch | null;
}) {
  const answer = useAnswerApproval(workspaceId);
  const [sent, setSent] = useState<ApprovalDecision | null>(null);
  const [showFiles, setShowFiles] = useState(false);
  const push = readGitPush(approval.input);
  const decide = (decision: ApprovalDecision) => {
    if (decision !== "deny" && !push) return;
    setSent(decision);
    answer.mutate({ approvalId: approval.id, decision }, { onError: () => setSent(null) });
  };
  return (
    <Card tabIndex={-1} aria-label="Push to GitHub" className="w-full gap-3 border-border p-3.5" data-approval-card>
      <div className="flex items-start gap-3">
        <span className="flex size-8 shrink-0 items-center justify-center rounded-lg bg-foreground text-background">
          <HugeiconsIcon icon={Upload04Icon} strokeWidth={1.75} aria-hidden className="size-4" />
        </span>
        <div className="flex min-w-0 flex-col gap-0.5">
          <div className="text-sm font-semibold text-foreground">{push ? pushQuestion(push, branch?.pullRequest) : approval.title}</div>
          <div className="flex min-w-0 items-center gap-1.5 text-xs text-muted-foreground">
            <AgentLogo agent={{ id: run.agent.id }} size={16} />
            <span className="truncate">{run.agent.name}</span>
            <HugeiconsIcon icon={ArrowRight02Icon} strokeWidth={1.75} aria-hidden className="size-3 shrink-0" />
            <span className="truncate">GitHub · {push?.repo ?? branch?.repo ?? ""}</span>
          </div>
        </div>
      </div>
      {push ? (
        <GitPushBody push={push} baseBranch={branch?.baseBranch} showFiles={showFiles} />
      ) : (
        <p className="text-xs text-warning">Part of this push couldn't be shown, so you can't allow it here. Say Not now, and ask {run.agent.name} to push less at once.</p>
      )}
      <div className="flex flex-wrap items-center gap-2">
        <Button shortcut="mod+enter" loading={sent === "allow_once"} disabled={!push || sent !== null} onClick={() => decide("allow_once")}>
          {branch?.pullRequest ? "Push" : "Push and open"}
        </Button>
        {push && push.files.length > 0 ? (
          <Button variant="outline" aria-expanded={showFiles} onClick={() => setShowFiles((value) => !value)}>
            {showFiles ? "Hide the changes" : "See the changes"}
          </Button>
        ) : null}
        <Button variant="ghost" shortcut="mod+backspace" loading={sent === "deny"} disabled={sent !== null} onClick={() => decide("deny")}>
          Not now
        </Button>
      </div>
    </Card>
  );
}

// --- the task's Code card (W115a, W115b) -------------------------------------------------------------

/** The task's branches, their pull requests and checks, under its description. Nothing without code. */
export function TaskCodeCard({
  workspaceId,
  taskId,
  live,
  canChangeWatch = false,
}: {
  workspaceId: string;
  taskId: string;
  live: RunView | null;
  /** The person the task's runs act for, and owners and admins, turn watching on or off. */
  canChangeWatch?: boolean;
}) {
  const branches = useQuery(taskBranchesQuery(workspaceId, taskId));
  const watch = useWatchTaskBranch(workspaceId, taskId);
  if (branches.isPending) return null;
  if (branches.isError) {
    if (isUnavailable(branches.error) || isNotBuilt(branches.error)) return null;
    return (
      <div className="flex max-w-[640px] items-center justify-between gap-3 rounded-xl border border-border px-3.5 py-2.5">
        <p className="text-xs text-destructive">The task's branch didn't load.</p>
        <Button variant="outline" size="sm" onClick={() => void branches.refetch()}>
          Try again
        </Button>
      </div>
    );
  }
  if (branches.data.length === 0) return null;
  const onWatch = (mountId: string, on: boolean) =>
    watch.mutate(
      { mountId, on },
      { onError: (error) => toast.error(on ? "Couldn't start watching" : "Couldn't stop watching", { description: error.message }) },
    );
  return (
    <CodeCard
      branches={branches.data}
      live={live}
      watching={{ canChange: canChangeWatch, pending: watch.isPending ? watch.variables.mountId : null, onChange: onWatch }}
    />
  );
}

/** The watch toggles' part of the Code card: who may flip them, the one flipping now, and the flip. */
export interface CodeCardWatching {
  canChange: boolean;
  pending: string | null;
  onChange: (mountId: string, on: boolean) => void;
}

export function CodeCard({
  branches,
  live,
  now = new Date(),
  watching,
}: {
  branches: readonly TaskBranch[];
  live: RunView | null;
  now?: Date;
  watching?: CodeCardWatching;
}) {
  return (
    <section aria-label="Code" className="flex max-w-[640px] flex-col overflow-hidden rounded-xl border border-border">
      <div className="flex h-10 items-center gap-2 border-b border-border bg-muted/50 px-3.5">
        <HugeiconsIcon icon={CodeIcon} strokeWidth={1.75} aria-hidden className="size-4 text-foreground" />
        <h2 className="flex-1 text-sm font-semibold text-foreground">Code</h2>
        <span className="text-xs text-muted-foreground">Made by this task</span>
      </div>
      {branches.map((branch) => (
        <BranchRows key={branch.mountId} branch={branch} waiting={waitingPush(live, branch.repo)} now={now} watching={watching} />
      ))}
    </section>
  );
}

function Row({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="flex min-h-11 items-center gap-3 border-b border-border px-3.5 py-2 last:border-b-0">
      <span className="w-[90px] shrink-0 text-xs text-muted-foreground">{label}</span>
      <div className="flex min-w-0 flex-1 items-center gap-2">{children}</div>
    </div>
  );
}

function BranchRows({ branch, waiting, now, watching }: { branch: TaskBranch; waiting: GitPushInput | null; now: Date; watching?: CodeCardWatching }) {
  const folder = pathParts(branch.path).pop() ?? branch.repo;
  const pull = branch.pullRequest;
  const status = waiting
    ? `${plural(waiting.commitCount, "commit")}, not pushed`
    : branch.pushedAt
      ? `Pushed ${timeAgo(branch.pushedAt, now)}`
      : "Not pushed yet";
  return (
    <>
      <Row label="Branch">
        <span className="flex h-6 shrink-0 items-center gap-1.5 rounded-md border border-border px-2 text-xs text-foreground">
          <FolderIcon className="size-3.5 text-muted-foreground" />
          {folder}
        </span>
        <BranchChip name={branch.branch} />
        <span className="shrink-0 text-xs text-muted-foreground">{status}</span>
      </Row>
      <Row label="Pull request">
        {pull ? (
          <PullChip pull={pull} />
        ) : (
          <span className="flex h-6 items-center gap-1.5 rounded-md border border-dashed border-border px-2 text-xs text-muted-foreground">
            <HugeiconsIcon icon={GitPullRequestIcon} strokeWidth={1.5} aria-hidden className="size-3.5" />
            {/* Pushes are Allowed unless a rule says Ask ("The push rule"): then the card waits for an OK. */}
            {waiting ? "Opens when you OK the push" : "Opens when the run ends"}
          </span>
        )}
      </Row>
      <Row label="Checks">
        <ChecksRow branch={branch} />
      </Row>
      {pull && branch.watch ? (
        <Row label="Watch">
          <WatchToggle
            watch={branch.watch}
            canChange={watching?.canChange ?? false}
            pending={watching?.pending === branch.mountId}
            onChange={(on) => watching?.onChange(branch.mountId, on)}
          />
        </Row>
      ) : null}
    </>
  );
}

function ChecksRow({ branch }: { branch: TaskBranch }) {
  if (!branch.pushedAt && !branch.pullRequest) {
    return (
      <span className="flex items-center gap-1.5 text-xs text-muted-foreground">
        <span aria-hidden className="size-3 rounded-full border border-dashed border-muted-foreground" />
        Run on GitHub after the push
      </span>
    );
  }
  const checks = branch.checks;
  if (!checks) {
    return branch.pullRequest ? (
      <a href={`${branch.pullRequest.url}/checks`} target="_blank" rel="noreferrer" className="flex items-center gap-1 text-xs text-link hover:underline">
        See them on GitHub
        <ExternalMark />
      </a>
    ) : (
      <span className="text-xs text-muted-foreground">Waiting for GitHub</span>
    );
  }
  const summary = summarizeChecks(checks);
  return (
    <>
      <span className="flex min-w-0 flex-1 flex-wrap items-center gap-1.5">
        {checks.map((check) => (
          <CheckChip key={check.name} check={check} />
        ))}
      </span>
      <span className={cn("shrink-0 text-xs", summary.state === "failed" ? "text-destructive" : "text-muted-foreground")}>{summary.text}</span>
    </>
  );
}

function CheckChip({ check }: { check: Check }) {
  const failed = checkFailed(check);
  const passed = checkPassed(check);
  return (
    <a
      href={check.url ?? undefined}
      target="_blank"
      rel="noreferrer"
      className={cn(
        "flex h-6 items-center gap-1 rounded-md border px-2 text-xs",
        failed ? "border-destructive/20 bg-destructive/10 text-destructive" : "border-border text-foreground",
      )}
    >
      {failed ? (
        <HugeiconsIcon icon={CancelCircleIcon} strokeWidth={1.75} aria-hidden className="size-3.5" />
      ) : passed ? (
        <HugeiconsIcon icon={Tick02Icon} strokeWidth={2} aria-hidden className="size-3 text-success" />
      ) : (
        <span aria-hidden className="size-2.5 animate-pulse rounded-full bg-muted-foreground/50" />
      )}
      {check.name}
    </a>
  );
}

// --- after the newest run: the push it made, and a failed check (W115b) ------------------------------

/** What GitHub says about the newest run's branches, under it in the task's activity. */
export function TaskRunGithub({ workspaceId, taskId, run, live, now }: { workspaceId: string; taskId: string; run: Run; live: RunView | null; now: Date }) {
  const branches = useQuery(taskBranchesQuery(workspaceId, taskId));
  const active = live ? !live.ended && live.status !== null : run.status === "queued" || run.status === "running" || run.status === "waiting_approval";
  const saidYes = (live?.approvals ?? []).some((approval) => isGitPush(approval.tool) && approval.resolved?.status === "allowed");
  return (
    <>
      {(branches.data ?? []).map((branch) => (
        <BranchAfterRun key={branch.mountId} branch={branch} run={run} workspaceId={workspaceId} taskId={taskId} now={now} active={active} saidYes={saidYes} />
      ))}
    </>
  );
}

function BranchAfterRun({
  branch,
  run,
  workspaceId,
  taskId,
  now,
  active,
  saidYes,
}: {
  branch: TaskBranch;
  run: Run;
  workspaceId: string;
  taskId: string;
  now: Date;
  active: boolean;
  saidYes: boolean;
}) {
  if (!branch.pushedAt) return null;
  const failed = (branch.checks ?? []).find(checkFailed) ?? null;
  return (
    <>
      <PushedRow branch={branch} by={saidYes ? firstName(run.startedBy.name) : null} now={now} />
      {failed && !active ? <CheckFailedCard branch={branch} check={failed} run={run} workspaceId={workspaceId} taskId={taskId} now={now} /> : null}
    </>
  );
}

/** "✓ Pushed 3 commits, opened #482 · Alex said yes · 4 min ago", to the pull request. */
export function PushedRow({ branch, by, now }: { branch: TaskBranch; by: string | null; now: Date }) {
  const body = (
    <>
      <span className="flex size-5 shrink-0 items-center justify-center rounded-full bg-success/10 text-success">
        <HugeiconsIcon icon={Tick02Icon} strokeWidth={2} aria-hidden className="size-3" />
      </span>
      <span className="flex min-w-0 flex-1 flex-col">
        <span className="truncate text-sm text-foreground">{pushedLine(branch)}</span>
        <span className="truncate text-xs text-muted-foreground">{[by ? `${by} said yes` : null, timeAgo(branch.pushedAt, now)].filter(Boolean).join(" · ")}</span>
      </span>
      {branch.pullRequest ? (
        <span className="text-muted-foreground">
          <ExternalMark />
        </span>
      ) : null}
    </>
  );
  const className = "flex items-center gap-2.5 rounded-xl border border-border px-3 py-2.5";
  return branch.pullRequest ? (
    <a href={branch.pullRequest.url} target="_blank" rel="noreferrer" className={cn(className, "outline-none hover:bg-accent focus-visible:bg-accent")}>
      {body}
    </a>
  ) : (
    <div className={className}>{body}</div>
  );
}

/** W115b: the check that failed, what it said, and Fix the failing check: a person presses it. */
export function CheckFailedCard({
  branch,
  check,
  run,
  workspaceId,
  taskId,
  now,
}: {
  branch: TaskBranch;
  check: Check;
  run: Run;
  workspaceId: string;
  taskId: string;
  now: Date;
}) {
  const fix = useFixCheck(workspaceId, taskId);
  const pull = branch.pullRequest;
  const claim = fixClaim(check, branch);
  const meta = [check.name, check.completedAt ? timeAgo(check.completedAt, now) : null].filter(Boolean).join(" · ");
  return (
    <Card tabIndex={-1} aria-label="A check failed" className="w-full gap-3 border-destructive/30 p-3.5">
      <div className="flex items-start gap-3">
        <GithubTile size={28}>
          <span className="absolute -right-1 -bottom-1 flex size-3.5 items-center justify-center rounded-full bg-destructive text-white ring-2 ring-card">
            <HugeiconsIcon icon={CancelCircleIcon} strokeWidth={2.5} aria-hidden className="size-2.5" />
          </span>
        </GithubTile>
        <div className="flex min-w-0 flex-col gap-0.5">
          <div className="text-sm font-semibold text-foreground">A check failed{pull ? ` on #${pull.number}` : ""}</div>
          <div className="truncate text-xs text-muted-foreground">{meta}</div>
        </div>
      </div>
      {check.summary ? (
        <pre className="max-h-40 overflow-auto rounded-lg border border-destructive/15 bg-destructive/5 px-3 py-2.5 font-mono text-xs leading-5 whitespace-pre-wrap text-foreground">
          {check.summary}
        </pre>
      ) : null}
      <p className="flex items-center gap-1.5 text-xs text-muted-foreground">
        <HugeiconsIcon icon={ArrowReloadHorizontalIcon} strokeWidth={1.75} aria-hidden className="size-3.5" />
        Picks up in this chat, on the same branch
      </p>
      <div className="flex flex-wrap items-center gap-2">
        <Button
          shortcut="mod+enter"
          loading={fix.isPending}
          disabled={!claim}
          onClick={() =>
            claim &&
            fix.mutate(
              // The same model (Auto when it ran on Auto) and effort as the run whose check failed.
              { agent: run.agent.id, ...restartModel(run), fixesCheck: claim },
              {
                onSuccess: () => toast.success(`${run.agent.name} is fixing ${check.name}`),
                onError: (error) => toast.error("Couldn't start the fix", { description: error.message }),
              },
            )
          }
        >
          <AgentLogo agent={{ id: run.agent.id }} size={16} />
          Fix the failing check
        </Button>
        {check.url ? (
          <a href={check.url} target="_blank" rel="noreferrer" className="inline-flex h-7 items-center gap-1.5 rounded-md border border-input bg-field px-2.5 text-sm text-foreground hover:bg-accent">
            See the log
            <ExternalMark />
          </a>
        ) : null}
      </div>
    </Card>
  );
}

/** The push card in a task's activity, with the task's branch in that repo. */
export function TaskGitPushCard({ approval, run, workspaceId, taskId }: { approval: RunApproval; run: Pick<Run, "agent">; workspaceId: string; taskId: string }) {
  const branches = useQuery(taskBranchesQuery(workspaceId, taskId));
  const repo = readGitPush(approval.input)?.repo.toLowerCase();
  const branch = (branches.data ?? []).find((each) => each.repo.toLowerCase() === repo) ?? null;
  return <GitPushApprovalCard approval={approval} run={run} workspaceId={workspaceId} branch={branch} />;
}
