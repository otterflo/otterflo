import { useId, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Button, buttonVariants } from "@otterflo/ui/components/button";
import { Card } from "@otterflo/ui/components/card";
import { ColorIcon } from "@otterflo/ui/components/color-icon";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from "@otterflo/ui/components/dropdown-menu";
import { IconSlot } from "@otterflo/ui/components/icon-slot";
import { SectionTitle } from "@otterflo/ui/components/page-title";
import { RowButton } from "@otterflo/ui/components/panel-row";
import { toast } from "@otterflo/ui/components/sonner";
import { StateLine } from "@otterflo/ui/components/state-line";
import { ThingCard } from "@otterflo/ui/components/thing-card";
import { ArrowUpRight01Icon, CancelCircleIcon, CodeIcon } from "@otterflo/ui/lib/icons";
import { cn } from "@otterflo/ui/lib/utils";
import type { PersonRef } from "@/features/chats/run-types";
import { openHere } from "@/features/chats/item-cards/item-card";
import { Answers, CardNote, WaitingCard, WaitsFor } from "@/features/chats/waiting-card";
import { goesOnWith } from "@/features/code/ask-task";
import { taskBranchFacts, taskChangeLine, taskWatch } from "@/features/code/branch-view";
import { BranchChecks } from "@/features/code/change-checks";
import { changeItem, type CardLink } from "@/features/code/change-item";
import { CopyLinkItem, GithubItem, itemIcon, WatchItem } from "@/features/code/menu-items";
import { useWorkingOn } from "@/features/code/working-on";
import { useAnswerApproval } from "@/features/tasks/queries";
import { firstName } from "@/features/tasks/format";
import type { RunApproval, RunView } from "@/features/tasks/run-events";
import type { ApprovalDecision, Run } from "@/features/tasks/types";
import { useActiveWorkspace } from "@/lib/api/use-workspace";
import { restartModel } from "@/lib/effort";
import { atTime, pageTime } from "@/lib/time";
import { useNow } from "@/lib/use-now";
import type { OpenItem } from "@/shell/open-item";
import { useOpenItem } from "@/shell/use-open-item";
import { taskBranchesQuery, useFixCheck, useWatchTaskBranch } from "./api";
import { branchUrl, checkFailed, fixClaim, pathParts, pushedLine, pushQuestion, readGitPush } from "./format";
import { ExternalMark, GithubLoadError, PullTag } from "./github-bits";
import { GitPushBody, isGitPush } from "./push-body";
import type { Check, GitPushInput, TaskBranch } from "./types";

/*
 * A task's code (contracts/github.md, "Repo work in every conversation"). Under its description its
 * change in each repository is a card that opens it in Code, where everything else about it is. In its
 * activity are the push that waits for an OK, the one that was made, and a check that failed.
 */

/** The push of a live run that waits for somebody's OK, in one repo. */
export function waitingPush(live: RunView | null | undefined, repo: string): (GitPushInput & { requestedFor: PersonRef }) | null {
  for (const approval of live?.approvals ?? []) {
    if (approval.resolved || !isGitPush(approval.tool)) continue;
    const push = readGitPush(approval.input);
    if (push && push.repo.toLowerCase() === repo.toLowerCase()) return { ...push, requestedFor: approval.requestedFor };
  }
  return null;
}

// --- under the description: the task's change ------------------------------------------------------

/** The task's change in each repository. Nothing for a task without code. */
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
  if (branches.isPending) return null;
  // GitHub not set up here, out of reach, or another failure: each says so (contracts/github.md, "Errors").
  if (branches.isError) return <GithubLoadError error={branches.error} failedText="The task's branch didn't load." onRetry={() => void branches.refetch()} />;
  return branches.data.length > 0 ? <LiveCode workspaceId={workspaceId} taskId={taskId} branches={branches.data} live={live} canChangeWatch={canChangeWatch} /> : null;
}

function LiveCode({ workspaceId, taskId, branches, live, canChangeWatch }: { workspaceId: string; taskId: string; branches: readonly TaskBranch[]; live: RunView | null; canChangeWatch: boolean }) {
  const { me } = useActiveWorkspace();
  const now = useNow(60_000);
  const watch = useWatchTaskBranch(workspaceId, taskId);
  const { run } = useWorkingOn({ chatId: null, taskId });
  const linkTo = useLinkTo();
  return (
    <CodeCard
      branches={branches}
      live={live}
      me={me.user.id}
      working={run?.agentName ?? null}
      now={now}
      linksOf={(branch) => ({ change: linkTo(changeItem(branch, { taskId })), code: linkTo(changeItem(branch, { taskId }, { tab: "files" })) })}
      watching={{
        pending: watch.isPending ? watch.variables.mountId : null,
        onChange: canChangeWatch
          ? (mountId, on) => watch.mutate({ mountId, on }, { onError: (error) => toast.error(on ? "Couldn't start watching" : "Couldn't stop watching", { description: error.message }) })
          : undefined,
      }}
    />
  );
}

/** From an item to where it opens, and to the address somebody can hand on. */
function useLinkTo(): (item: OpenItem) => CardLink {
  const opener = useOpenItem();
  return (item) => ({ href: opener.href(item), onOpen: () => opener.open(item), address: opener.href(item) });
}

/** The change's page, and the one with every line. */
export interface CodeCardLinks {
  change: CardLink;
  code: CardLink;
}

/** Whether an agent goes on with each pull request by itself: the one changing now, and the change, for who may make it. */
export interface CodeCardWatching {
  pending: string | null;
  onChange?: (mountId: string, on: boolean) => void;
}

export interface CodeCardProps {
  branches: readonly TaskBranch[];
  live: RunView | null;
  /** Who is looking: a push that waits is theirs to allow, or somebody else's. */
  me?: string | null;
  /** The agent at work on the task, by name. */
  working?: string | null;
  now?: Date;
  /** Left out where there is nowhere to go: then the cards only say what there is. */
  linksOf?: (branch: TaskBranch) => CodeCardLinks;
  watching?: CodeCardWatching;
}

export function CodeCard({ branches, now = new Date(), linksOf, ...rest }: CodeCardProps) {
  const id = useId();
  return (
    <section aria-labelledby={id} className="flex min-w-0 flex-col gap-2">
      <SectionTitle id={id}>Code</SectionTitle>
      {branches.map((branch) => (
        <TaskChange key={branch.mountId} branch={branch} now={now} links={linksOf?.(branch)} {...rest} />
      ))}
    </section>
  );
}

function TaskChange({ branch, live, me = null, working = null, now, links, watching }: Omit<CodeCardProps, "branches" | "linksOf" | "now"> & { branch: TaskBranch; now: Date; links?: CodeCardLinks }) {
  const pull = branch.pullRequest;
  const folder = pathParts(branch.path).pop() ?? branch.repo;
  const title = pull?.title ?? folder;
  const push = waitingPush(live, branch.repo);
  const waiting = push && { commitCount: push.commitCount, mine: push.requestedFor.userId === me, person: firstName(push.requestedFor.name) };
  const line = taskChangeLine(branch, { waiting, working });
  return (
    <div data-slot="task-change" className="flex min-w-0 flex-col gap-1">
      <ThingCard
        icon={<ColorIcon name="code" size={16} />}
        title={title}
        note={pull ? folder : branch.pushedAt ? `Pushed ${atTime(branch.pushedAt, now)}` : undefined}
        tags={push && waiting ? <WaitsFor mine={waiting.mine} name={push.requestedFor.name} /> : pull ? <PullTag pull={pull} /> : undefined}
        render={links ? <a href={links.change.href} title={[branch.repo, pull ? `#${pull.number}` : null, branch.branch].filter(Boolean).join(", ")} onClick={(event) => openHere(event, links.change.onOpen)} /> : undefined}
        menu={links ? <TaskChangeMenu title={title} branch={branch} links={links} watching={watching} /> : undefined}
      />
      <BranchChecks checks={taskBranchFacts(branch).checks} now={now} />
      {line ? <p className="px-1 text-xs text-muted-foreground">{line}</p> : null}
    </div>
  );
}

function TaskChangeMenu({ title, branch, links, watching }: { title: string; branch: TaskBranch; links: CodeCardLinks; watching?: CodeCardWatching }) {
  const { mountId, pullRequest, pushedAt } = branch;
  const github = pullRequest?.url ?? (pushedAt ? branchUrl(branch.repo, branch.branch) : null);
  const onChange = watching?.onChange;
  const watch = taskWatch(branch, onChange && ((on) => onChange(mountId, on)));
  return (
    <DropdownMenu>
      <DropdownMenuTrigger render={<RowButton label={`More for ${title}`} />} />
      <DropdownMenuContent align="end" className="w-[272px]">
        <DropdownMenuItem onClick={links.change.onOpen}>
          {itemIcon(ArrowUpRight01Icon)}
          Open
        </DropdownMenuItem>
        <DropdownMenuItem onClick={links.code.onOpen}>
          {itemIcon(CodeIcon)}
          Review the code
        </DropdownMenuItem>
        {github ? <GithubItem url={github} /> : null}
        <CopyLinkItem address={() => new URL(links.change.address, window.location.origin).href} />
        {watch ? (
          <>
            <DropdownMenuSeparator />
            <WatchItem watch={watch} disabled={watching?.pending === mountId} />
          </>
        ) : null}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

// --- in the activity: a push that waits ------------------------------------------------------------

/** "Push 3 commits and open a pull request?": Push and open ⌘↵, See the changes, Not now ⌘⌫. It shows only to whom it waits for. */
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
  const question = push ? pushQuestion(push, branch?.pullRequest) : approval.title;
  const decide = (decision: ApprovalDecision) => {
    if (decision !== "deny" && !push) return;
    setSent(decision);
    answer.mutate({ approvalId: approval.id, decision }, { onError: () => setSent(null) });
  };
  return (
    <WaitingCard approval={approval} viewerId={approval.requestedFor.userId} icon={<ColorIcon name="git" />} title={question} label={question} note={`${run.agent.name} pushes to ${push?.repo ?? branch?.repo ?? "GitHub"} on GitHub`} className="w-full">
      {push ? (
        <GitPushBody push={push} baseBranch={branch?.baseBranch} showFiles={showFiles} />
      ) : (
        <CardNote>Part of this push couldn't be shown, so you can't allow it here. Say Not now, and ask {run.agent.name} to push less at once.</CardNote>
      )}
      <Answers>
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
      </Answers>
    </WaitingCard>
  );
}

/** The push card in a task's activity, with the task's branch in that repo. */
export function TaskGitPushCard({ approval, run, workspaceId, taskId }: { approval: RunApproval; run: Pick<Run, "agent">; workspaceId: string; taskId: string }) {
  const branches = useQuery(taskBranchesQuery(workspaceId, taskId));
  const repo = readGitPush(approval.input)?.repo.toLowerCase();
  const branch = (branches.data ?? []).find((each) => each.repo.toLowerCase() === repo) ?? null;
  return <GitPushApprovalCard approval={approval} run={run} workspaceId={workspaceId} branch={branch} />;
}

// --- after the newest run: the push it made, and a failed check --------------------------------------

/** What GitHub says about the newest run's branches, under it in the task's activity. */
export function TaskRunGithub({ workspaceId, taskId, run, live, now }: { workspaceId: string; taskId: string; run: Run; live: RunView | null; now: Date }) {
  const branches = useQuery(taskBranchesQuery(workspaceId, taskId));
  const linkTo = useLinkTo();
  const active = live ? !live.ended && live.status !== null : run.status === "queued" || run.status === "running" || run.status === "waiting_approval";
  const saidYes = (live?.approvals ?? []).some((approval) => isGitPush(approval.tool) && approval.resolved?.status === "allowed");
  return (
    <>
      {(branches.data ?? []).map((branch) => {
        if (!branch.pushedAt) return null;
        // One that is merged or closed has nothing left to fix, and without a pull request nobody can be sent to it.
        const failed = branch.pullRequest?.state === "open" ? branch.checks?.find(checkFailed) : undefined;
        return (
          <div key={branch.mountId} className="contents">
            <PushedRow branch={branch} by={saidYes ? firstName(run.startedBy.name) : null} now={now} link={linkTo(changeItem(branch, { taskId }))} />
            {failed && !active ? <CheckFailedCard branch={branch} check={failed} run={run} workspaceId={workspaceId} taskId={taskId} now={now} /> : null}
          </div>
        );
      })}
    </>
  );
}

/** "Pushed 3 commits, opened #482 · Alex said yes", to the change. */
export function PushedRow({ branch, by, now, link }: { branch: TaskBranch; by: string | null; now: Date; link?: CardLink }) {
  return (
    <StateLine
      mark="ok"
      text={[pushedLine(branch), by ? `${by} said yes` : null].filter(Boolean).join(" · ")}
      time={pageTime(branch.pushedAt, now)}
      render={link ? <a href={link.href} onClick={(event) => openHere(event, link.onOpen)} /> : undefined}
    />
  );
}

/** The check that failed, what it said, and Fix the failing check: a person presses it. */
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
  const title = `A check failed${pull ? ` on #${pull.number}` : ""}`;
  return (
    // The card's own keys, as on one that waits for an answer: a click on it puts the focus there.
    <Card role="group" tabIndex={-1} aria-label={title} className="w-full gap-3 rounded-lg p-3 focus-visible:border-border-focus">
      <div className="flex min-w-0 items-start gap-2.5">
        <IconSlot icon={CancelCircleIcon} className="mt-0.5 text-destructive" />
        <div className="flex min-w-0 flex-1 flex-col gap-1">
          <span className="text-sm font-medium wrap-anywhere text-foreground">{title}</span>
          <span className="text-[12px] leading-4 wrap-anywhere text-muted-foreground">{[check.name, check.completedAt ? pageTime(check.completedAt, now) : null].filter(Boolean).join(" · ")}</span>
        </div>
      </div>
      {check.summary ? (
        <pre dir="auto" tabIndex={0} aria-label={`What ${check.name} says`} className="max-h-40 overflow-auto rounded-md border border-transparent bg-muted px-3 py-2.5 font-mono text-[12px] leading-4.5 wrap-anywhere whitespace-pre-wrap text-foreground outline-none focus-visible:border-border-focus">
          {check.summary}
        </pre>
      ) : null}
      <p className="text-xs text-muted-foreground">{goesOnWith({ agent: run.agent, taskId })}, on the same branch</p>
      <Answers>
        <Button
          variant="outline"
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
          Fix the failing check
        </Button>
        {check.url ? (
          <a href={check.url} target="_blank" rel="noreferrer" className={cn(buttonVariants({ variant: "ghost" }))}>
            See the log
            <ExternalMark />
          </a>
        ) : null}
      </Answers>
    </Card>
  );
}
