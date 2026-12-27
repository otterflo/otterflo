import { useState, type ReactNode } from "react";
import { Button } from "@otterflo/ui/components/button";
import { Card } from "@otterflo/ui/components/card";
import { ShortcutScope } from "@otterflo/ui/components/kbd";
import { RunStatusIcon } from "@otterflo/ui/components/run-row";
import { HalftoneSea } from "@otterflo/ui/components/halftone-sea";
import {
  Alert02Icon,
  AlertCircleIcon,
  ArrowDown01Icon,
  ArrowUp01Icon,
  CheckmarkSquare02Icon,
  CloudIcon,
  ComputerTerminal01Icon,
  FileEditIcon,
  Globe02Icon,
  HistoryIcon,
  HugeiconsIcon,
  LaptopIcon,
  PencilEdit02Icon,
  ServerStack01Icon,
  Wrench01Icon,
  type IconSvgElement,
} from "@otterflo/ui/lib/icons";
import { cn } from "@otterflo/ui/lib/utils";
import { ApprovalInput } from "@/features/chats/approval-input";
import { canAllow, goesOut, offersAlwaysAllow } from "@/features/chats/approval-text";
import { agentDisplayName } from "@/lib/agents";
import { useActiveWorkspace } from "@/lib/api/use-workspace";
import { useRunners } from "@/features/runners/api";
import { EndedBadge, endingRunnerName, RunnerEndedBody, RunnerWaitNotice, runnerOf } from "@/features/runners/run-notice";
import { PresenceDot } from "@/features/runners/runner-mark";
import { ranFor, runnerEnding, runnerWait } from "@/features/runners/run-wait";
import { presenceOf } from "@/features/runners/status";
import { MacChip, MacWaitCard } from "@/features/runners/runs-on";
import { useMacRun } from "@/features/runners/use-mac-run";
import { livePlace } from "@/features/run-locations/place-events";
import { RunPlaceNoteView } from "@/features/run-locations/run-place-rows";
import { runPlaceNote } from "@/features/run-locations/words";
import { BudgetStopNotice } from "@/features/spend/ask";
import { dollars, duration, firstName, plural, timeAgo } from "./format";
import { useAnswerApproval } from "./queries";
import { isPlanTool, stepName, type NamePart } from "@otterflo/agent-registry/step-names";
import { ChatItemsProvider } from "@/features/chats/chat-markdown";
import { NameText, PlanLine } from "@/features/chats/work-line";
import { WorkingWord } from "@/features/chats/working-word";
import { furthestStatus, WAITING_HELPERS, type RunApproval, type RunStep, type RunView } from "./run-events";
import { AgentTile } from "./task-bits";
import type { Approval, ApprovalDecision, Run, RunStatus, SandboxKind } from "./types";
import { type PlanLimit, planLimitLine } from "@/features/machines/plan-limit";
import { TaskAgentsCard } from "@/features/swarms/agents-card";
import { DoneLine } from "@/features/runs/done-line";
import { RunNoticeLine } from "@/features/runs/run-notice-line";
import { SummaryText } from "@/features/runs/summary-text";

/*
 * An agent run in a task's activity (W17 working, W18 finished): who works for whom, the steps,
 * what it asks for, how it ended, where it runs and what it spent. Live while the run goes.
 */

const placeLabels: Record<SandboxKind, string> = {
  docker: "This server",
  runner: "Runner",
  desktop: "Desktop app",
  hosted: "Otterflo cloud",
  mac: "Their computer",
};

/** What a run looks like now: its events when followed, else the run as the activity has it. */
export interface RunNow {
  status: RunStatus;
  summary: string | null;
  error: string | null;
  /** A run on the person's own Claude plan that hit its limit: which window, and when it resets. */
  planLimit: PlanLimit | null;
  changedFiles: string[];
  conflicts: string[];
  usage: Run["usage"];
}

export function runNow(run: Run, live: RunView | null | undefined): RunNow {
  const ended = live?.ended ?? false;
  return {
    status: furthestStatus(live?.status, run.status),
    summary: (ended ? live?.summary : null) ?? run.summary,
    error: (ended ? live?.error : null) ?? run.error,
    planLimit: ended ? (live?.planLimit ?? null) : null,
    changedFiles: ended && live ? live.changedFiles : run.changedFiles,
    conflicts: ended && live ? live.conflicts : run.conflicts,
    usage: live?.usage ?? run.usage,
  };
}

function lowerFirst(text: string): string {
  return text.charAt(0).toLowerCase() + text.slice(1);
}

/** A step as the chat's work line names it ("Reading brand.md", "Read brand.md"); a hidden one by its place only. */
function cardStepName(step: RunStep, tense: "live" | "done"): NamePart[] {
  if (step.hidden || !step.tool) return [step.title];
  return stepName({ tool: step.tool, title: step.title, paths: step.paths, summary: step.summary, status: step.status }, tense);
}

export function RunCard({
  run,
  live,
  me,
  now,
  onRetry,
  onMoveBack,
  onStartAgain,
  starting,
}: {
  run: Run;
  live?: RunView | null;
  /** The person viewing: a run waiting for them says so. */
  me: string;
  now: Date;
  /** For a failed run: start it again. */
  onRetry?: () => void;
  /** For a failed run that left the task in progress with the agent: give it back. */
  onMoveBack?: () => void;
  /**
   * For a run its remote runner ended (W103): start it again the same way, on the same runner.
   * `onRetry` is Start elsewhere then: it opens the picker.
   */
  onStartAgain?: () => void;
  /** Start again is on its way. */
  starting?: boolean;
}) {
  const [open, setOpen] = useState(false);
  const state = runNow(run, live);
  const forMe = run.startedBy.userId === me;
  const name = agentDisplayName(run.agent);
  const who = firstName(run.startedBy.name);
  // A plan step (TodoWrite, update_plan) has no line: the plan line moves instead.
  const steps = (live?.steps ?? []).filter((step) => step.hidden || !step.tool || !isPlanTool(step.tool));
  const done = steps.filter((step) => step.status !== "running");
  const current = [...steps].reverse().find((step) => step.status === "running");
  const asking = (live?.approvals ?? []).filter((approval) => !approval.resolved);
  const active = state.status === "queued" || state.status === "running" || state.status === "waiting_approval";

  // A run sent to a remote runner (W103): waiting for it, or ended by it. Members see no runners.
  const { workspace } = useActiveWorkspace();
  const { runners } = useRunners(workspace.id, workspace.role);
  const runnerId = run.sandbox?.kind === "runner" ? (run.sandbox.runnerId ?? null) : null;
  const runner = runnerOf(runners, runnerId);
  const wait = active ? runnerWait({ status: state.status, createdAt: run.createdAt, runnerId }, runner, now) : null;
  const ending = state.status === "failed" ? runnerEnding(state.error, { onRemoteRunner: Boolean(runnerId) }) : null;
  const runnerName = ending ? endingRunnerName(ending, runner) : null;
  // A run on its person's own Mac (W119): teammates see "on Alex's Mac", its person sees it wait while the Mac sleeps.
  const onMac = useMacRun(run, state.status, me, steps.length);

  // A lead whose turn ended while the agents it started work (features/swarms): its card below says how they do.
  const waitingOnAgents = state.status === WAITING_HELPERS;
  const right = waitingOnAgents ? (
      <span className="text-xs whitespace-nowrap text-muted-foreground">Waiting for its subagents</span>
    ) : state.status === "waiting_approval" ? (
      // It keeps its sea while it waits; the words turn amber.
      <span className="flex items-center gap-1.5 text-xs font-medium whitespace-nowrap text-warning">
        <HalftoneSea state="working" size="row" />
        {forMe ? "Waiting for you" : `Waiting for ${who}`}
      </span>
    ) : state.status === "running" ? (
      <span className="flex items-center gap-1.5 text-xs whitespace-nowrap text-tint-foreground">
        <HalftoneSea state="working" size="row" />
        {duration(run.startedAt ?? run.createdAt, null, now)}
      </span>
    ) : state.status === "queued" ? (
      <span className="text-xs whitespace-nowrap text-muted-foreground">Queued</span>
    ) : state.status === "failed" ? (
      ending ? (
        <EndedBadge />
      ) : (
        <span className="text-xs font-medium whitespace-nowrap text-destructive">Failed</span>
      )
    ) : state.status === "stopped" ? (
      <span className="text-xs whitespace-nowrap text-muted-foreground">Stopped</span>
    ) : (
      <span className="text-xs whitespace-nowrap text-muted-foreground">{duration(run.startedAt ?? run.createdAt, run.finishedAt, now)}</span>
    );

  const files = state.changedFiles.length;
  // A run on the person's own server or cloud machine (contracts/run-locations.md): its place by name, on their plan.
  // Where it is now, with what `run.waiting` and `run.rerouted` said since the card loaded (contracts/run-locations.md).
  const place = livePlace(run, live?.place);
  // A note that it went elsewhere says where it is: a queued run then needs no second line.
  const noted = !place.waiting && runPlaceNote(place, { mine: forMe, workspaceName: workspace.name }) !== null;
  const queuedOn = place.location && place.location.kind !== "cloud" ? place.location.name : null;
  const ownPlace = !onMac.mac && !runnerId && place.location && place.location.kind !== "cloud" ? place.location : null;
  const spend =
    ownPlace?.billing.model === "plan"
      ? (run.sandbox?.plan ?? "Your own plan")
      : onMac.mac
        ? onMac.planCost
        : state.usage.costCents !== null && state.usage.costCents !== undefined
          ? `${dollars(Math.round(state.usage.costCents))} of ${dollars(run.budget.maxCostCents)}`
          : `${run.budget.maxMinutes} min budget`;

  const content = (
    <>
      <div className="flex items-center gap-2 px-3 pt-2.5 pb-1.5">
        <AgentTile size="sm" variant={active || state.status === "finished" ? "default" : "muted"} />
        <span className="min-w-0 flex-1 truncate text-sm text-muted-foreground">
          <span className="font-semibold text-foreground">{name}</span> {ending ? `on ${runnerName}` : `for ${who}`}
        </span>
        {onMac.mac && !ending ? <MacChip name={onMac.mac.name} /> : null}
        {right}
      </div>

      <div className="flex flex-col px-3 pb-1.5">
        {/* Where it ran when that isn't where it was sent, and who pays now (contracts/run-locations.md). */}
        {place.waiting ? null : <RunPlaceNoteView fields={place} mine={forMe} workspaceName={workspace.name} agentName={name} harness={run.agent.harness} className="mb-1" />}
        {/* Why it has no repo checkouts, before its work (`run.notice`). */}
        {live?.notice ? <RunNoticeLine notice={live.notice} className="mb-1" /> : null}
        {/* The agent's plan, as the chat shows it: how far along, what it is on, the checklist. */}
        {live?.plan?.length ? <PlanLine entries={live.plan} /> : null}
        {done.length > 0 ? (
          <button
            type="button"
            className="flex h-7 items-center gap-2 rounded-sm text-left text-sm outline-none focus-visible:bg-accent"
            aria-expanded={open}
            onClick={() => setOpen((value) => !value)}
          >
            <span className="flex w-5 shrink-0 justify-center">
              <RunStatusIcon status="finished" className="size-3.5" />
            </span>
            <span className="min-w-0 flex-1 truncate">
              {plural(done.length, "step done", "steps done")}
              {state.status === "finished" && files > 0 ? ` · ${plural(files, "file changed", "files changed")}` : null}
            </span>
            <HugeiconsIcon icon={open ? ArrowUp01Icon : ArrowDown01Icon} strokeWidth={1.75} aria-hidden className="size-3.5 text-muted-foreground" />
          </button>
        ) : null}
        {open
          ? done.map((step) => (
              <div key={step.stepId} className="flex min-h-6 items-center gap-2 pl-7 text-xs text-muted-foreground">
                <span className="min-w-0 flex-1 truncate">
                  <NameText parts={cardStepName(step, "done")} />
                </span>
                {step.status === "error" ? <span className="text-destructive">Error</span> : null}
                {step.status === "denied" ? <span>Not allowed</span> : null}
              </div>
            ))
          : null}

        {/* What it did on its own that can be undone: Undo is for the person it works for, as cards are. */}
        {(live?.done ?? []).map((action) => (
          <DoneLine key={`done-${action.seq}`} action={action} canUndo={forMe} className="pl-7" />
        ))}

        {current && state.status === "running" ? (
          <Line icon={<HalftoneSea state="working" size="glyph" />} className="text-tint-foreground">
            <NameText parts={cardStepName(current, "live")} />
          </Line>
        ) : null}

        {asking.map((approval) => (
          <Line key={approval.id} icon={<span className="size-1.5 rounded-full bg-warning" />} className="font-medium text-warning">
            Asks to {lowerFirst(approval.title)}
          </Line>
        ))}

        {onMac.wait ? (
          <MacWaitCard
            wait={onMac.wait}
            choice={onMac.choice}
            onFinishInCloud={onMac.onFinishInCloud}
            finishing={onMac.finishing}
            onWait={onMac.onWait}
            cloudCost={onMac.cloudCost}
            className="my-1"
          />
        ) : wait ? (
          <RunnerWaitNotice wait={wait} runner={runner} className="my-1" />
        ) : active && place.waiting ? (
          <RunPlaceNoteView fields={place} mine={forMe} workspaceName={workspace.name} agentName={name} harness={run.agent.harness} className="my-1" />
        ) : state.status === "queued" && !noted ? (
          <Line icon={<RunStatusIcon status="queued" />} className="text-muted-foreground">
            {queuedOn ? `Waiting for ${queuedOn} to start it` : "Waiting for a runner"}
          </Line>
        ) : null}

        {state.status === "running" && !current && asking.length === 0 && !wait && !onMac.wait ? (
          <Line icon={<HalftoneSea state="working" size="glyph" />} className="text-tint-foreground">
            {live?.thinking ? "Thinking" : live?.streaming ? "Writing" : <WorkingWord runId={run.id} />}
          </Line>
        ) : null}

        {state.status === "finished" && done.length === 0 ? (
          <Line icon={<RunStatusIcon status="finished" className="size-3.5" />}>
            {files > 0 ? `Finished · ${plural(files, "file changed", "files changed")}` : "Finished · no files changed"}
          </Line>
        ) : null}

        {state.status === "stopped" ? (
          <>
            <Line icon={<RunStatusIcon status="stopped" />} className="text-muted-foreground">
              {live?.stoppedBy ? `Stopped by ${firstName(live.stoppedBy)}` : <SummaryText text={state.summary ?? "Stopped"} />}
            </Line>
            {/* A budget stopped it: its person can ask to carry on (features/spend, W44). */}
            <BudgetStopNotice runId={run.id} summary={state.summary} startedBy={run.startedBy.userId} viewerId={me} className="pb-1.5 pl-7" />
            {forMe && onMoveBack ? (
              <div className="flex gap-1.5 pb-1.5 pl-7">
                {onRetry ? (
                  <Button size="sm" variant="outline" onClick={onRetry}>
                    Start again
                  </Button>
                ) : null}
                <Button size="sm" variant="ghost" onClick={onMoveBack}>
                  Move back to Todo
                </Button>
              </div>
            ) : null}
          </>
        ) : null}

        {state.status === "failed" && ending ? (
          <div className="pt-0.5 pb-1.5">
            <RunnerEndedBody
              error={state.error ?? "The run ended."}
              ending={ending}
              context={endedContext(run)}
              onStartAgain={forMe ? onStartAgain : undefined}
              onStartElsewhere={forMe ? onRetry : undefined}
              starting={starting}
            />
          </div>
        ) : state.status === "failed" ? (
          <div className="flex flex-col gap-2 pt-0.5 pb-1.5">
            <div className="flex gap-2 text-sm">
              <span className="flex h-[18px] w-5 shrink-0 items-center justify-center">
                <HugeiconsIcon icon={AlertCircleIcon} strokeWidth={2} aria-hidden className="size-3.5 text-destructive" />
              </span>
              <span className="min-w-0 flex-1">
                <span className="font-medium text-destructive">{name} stopped with an error.</span>{" "}
                <span className="text-foreground">{state.error ?? "It didn't say why."}</span>
              </span>
            </div>
            {state.planLimit ? <p className="pl-7 text-xs text-muted-foreground">{planLimitLine(state.planLimit)}</p> : null}
            {forMe && (onRetry || onMoveBack) ? (
              <div className="flex gap-1.5 pl-7">
                {onRetry ? (
                  <Button size="sm" variant="outline" onClick={onRetry}>
                    Try again
                  </Button>
                ) : null}
                {onMoveBack ? (
                  <Button size="sm" variant="ghost" onClick={onMoveBack}>
                    Move back to Todo
                  </Button>
                ) : null}
              </div>
            ) : null}
          </div>
        ) : null}

        {/* The agents it started, with their states (features/swarms). */}
        <TaskAgentsCard run={run} me={me} waiting={waitingOnAgents} className="my-1.5" />

        {state.conflicts.length > 0 ? (
          <div className="flex gap-2 py-1 text-xs text-warning">
            <span className="flex w-5 shrink-0 justify-center pt-px">
              <HugeiconsIcon icon={Alert02Icon} strokeWidth={2} aria-hidden className="size-3" />
            </span>
            <span>
              {plural(state.conflicts.length, "file was", "files were")} saved by someone else meanwhile, so {name}'s version wasn't kept.
            </span>
          </div>
        ) : null}
      </div>

      <div className="flex h-9 shrink-0 items-center gap-1.5 border-t border-border px-3 text-xs text-muted-foreground">
        <HugeiconsIcon icon={onMac.mac ? LaptopIcon : runnerId || (ownPlace && ownPlace.kind !== "machine") ? ServerStack01Icon : CloudIcon} strokeWidth={1.75} aria-hidden className="size-3.5" />
        <span className="flex min-w-0 flex-1 items-center gap-1.5">
          {runner ? <PresenceDot presence={presenceOf(runner)} /> : null}
          <span className="truncate">
            {onMac.mac
              ? onMac.mac.name
              : runnerId
                ? (runner?.name ?? "A runner")
                : ownPlace
                  ? ownPlace.name
                  : run.sandbox
                  ? (placeLabels[run.sandbox.kind] ?? "Otterflo")
                  : "Otterflo"}{" "}
            · {spend}
          </span>
        </span>
        {!active && run.finishedAt ? <span className="shrink-0">{timeAgo(run.finishedAt, now)}</span> : null}
      </div>
    </>
  );

  // A run its runner ended is a card of its own: ⌘↵ starts it again while focus is in it.
  // Files and tasks its steps name open as a chat's do.
  return (
    <ChatItemsProvider>
      {ending ? (
        <ShortcutScope aria-label={`${name} on ${runnerName}, ended`} className="flex w-full flex-col rounded-xl border border-destructive/25 bg-background">
          {content}
        </ShortcutScope>
      ) : (
        <div className="flex w-full flex-col rounded-xl border border-border bg-background">{content}</div>
      )}
    </ChatItemsProvider>
  );
}

/** "DEV-212 · ran 6 min before it ended", or "never started" for a run no runner picked up. */
function endedContext(run: Run): string {
  const ran = ranFor(run.startedAt, run.finishedAt) ?? (run.startedAt ? null : "never started");
  return [run.taskId, ran].filter(Boolean).join(" · ");
}

function Line({ icon, children, className }: { icon: ReactNode; children: ReactNode; className?: string }) {
  return (
    <div className={cn("flex min-h-7 items-center gap-2 text-sm", className)}>
      <span className="flex w-5 shrink-0 items-center justify-center">{icon}</span>
      <span className="min-w-0 flex-1 truncate">{children}</span>
    </div>
  );
}

function toolIcon(tool: string): IconSvgElement {
  if (tool === "shell" || tool === "bash") return ComputerTerminal01Icon;
  if (tool === "edit" || tool === "write" || tool === "patch") return PencilEdit02Icon;
  if (tool === "webfetch" || tool === "web_search" || tool === "web_fetch") return Globe02Icon;
  if (tool === "write_file") return FileEditIcon;
  if (tool === "restore_version") return HistoryIcon;
  if (tool === "create_task" || tool === "update_task") return CheckmarkSquare02Icon;
  return Wrench01Icon;
}

/** What the chats' input view reads from an approval. */
export interface ApprovalRequest {
  tool: string;
  details: string;
  input: Record<string, unknown>;
  inputTruncated?: boolean;
}

/**
 * An approval as the chats' input view and Allow rule read it (features/chats/approval-input.tsx,
 * approval-text.ts): the tool input as an object. The API marks an input it had to cut at 64 KiB
 * with `inputTruncated` inside it; the flag is copied to the top too, for readers that look there.
 */
export function approvalRequest(approval: Pick<Approval, "tool" | "details" | "input">): ApprovalRequest {
  const input =
    approval.input && typeof approval.input === "object" && !Array.isArray(approval.input) ? (approval.input as Record<string, unknown>) : {};
  return { tool: approval.tool, details: approval.details, input, ...(input.inputTruncated === true ? { inputTruncated: true } : {}) };
}

/**
 * An approval card (W17): what the agent wants to do, for the person it works for, with the
 * request itself (the command, or the path and the content it would save). Deny ⌘⌫, Always allow
 * ⌥⌘↵ (where a chat's card offers it), Allow once ⌘↵, while focus is in the card. When the API cut the
 * input short, nobody can check all of it, so Allow is off and only Deny works.
 */
export function ApprovalCard({
  approval,
  agentName,
  workspaceId,
  now,
  run = null,
}: {
  approval: RunApproval;
  /** The card's run, for its permission mode: a run in Ask offers Allow once and Deny only. */
  run?: { permissionMode?: string | null } | null;
  /** The agent asking: "Ask Claude Code to split it up". */
  agentName: string;
  workspaceId: string;
  now: Date;
}) {
  const answer = useAnswerApproval(workspaceId);
  const [sent, setSent] = useState<ApprovalDecision | null>(null);
  const request = approvalRequest(approval);
  const allowable = canAllow(request);
  const decide = (decision: ApprovalDecision) => {
    if (decision !== "deny" && !allowable) return;
    setSent(decision);
    answer.mutate({ approvalId: approval.id, decision }, { onError: () => setSent(null) });
  };
  const minutesLeft = approval.expiresAt ? Math.max(0, Math.round((new Date(approval.expiresAt).getTime() - now.getTime()) / 60_000)) : null;
  return (
    <Card tabIndex={-1} data-approval-card={approval.id} data-goes-out={goesOut(approval) || undefined} className="w-full border-border">
      <div className="flex items-start gap-3 p-3.5">
        <span className="flex size-8 shrink-0 items-center justify-center rounded-md border border-border bg-muted text-foreground">
          <HugeiconsIcon icon={toolIcon(approval.tool)} strokeWidth={1.5} aria-hidden className="size-4" />
        </span>
        <div className="flex min-w-0 flex-col gap-0.5">
          <div className="text-sm font-semibold text-foreground">{approval.title}</div>
          <div className="text-xs text-muted-foreground">{approval.details}</div>
          {minutesLeft !== null ? (
            <div className="pt-1 text-xs text-muted-foreground">
              {minutesLeft <= 1 ? "Expires in about a minute" : `Expires in ${minutesLeft} min`}
            </div>
          ) : null}
        </div>
      </div>
      <div className="flex min-w-0 flex-col gap-2 px-3.5 pb-3">
        {/* The header already says what it wants: the box shows the request, or nothing. */}
        <ApprovalInput approval={{ ...request, details: "" }} whole={goesOut(approval)} agentName={agentName} mine />
      </div>
      <div className="flex items-center gap-2 px-3.5 pb-3.5">
        <Button variant="ghost" shortcut="mod+backspace" loading={sent === "deny"} disabled={sent !== null} onClick={() => decide("deny")}>
          Deny
        </Button>
        <span className="flex-1" />
        {offersAlwaysAllow({ ...approval, input: request.input }, run) ? (
          <Button
            variant="outline"
            shortcut="alt+mod+enter"
            loading={sent === "always_allow"}
            disabled={!allowable || sent !== null}
            onClick={() => decide("always_allow")}
          >
            Always allow
          </Button>
        ) : null}
        <Button shortcut="mod+enter" loading={sent === "allow_once"} disabled={!allowable || sent !== null} onClick={() => decide("allow_once")}>
          Allow once
        </Button>
      </div>
    </Card>
  );
}
