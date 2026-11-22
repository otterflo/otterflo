import { toast } from "@otterflo/ui/components/sonner";
import { AgentTile } from "@otterflo/ui/components/agent-tile";
import { Button } from "@otterflo/ui/components/button";
import { RunList, RunRow, RunStatusIcon } from "@otterflo/ui/components/run-row";
import { Spinner } from "@otterflo/ui/components/spinner";
import { Tooltip, TooltipContent, TooltipTrigger } from "@otterflo/ui/components/tooltip";
import { Alert02Icon, AlertCircleIcon, ArrowReloadHorizontalIcon, HugeiconsIcon, LockKeyIcon } from "@otterflo/ui/lib/icons";
import { cn } from "@otterflo/ui/lib/utils";
import type { Message } from "@/lib/api/types";
import { useTreeState } from "@/lib/storage/workspace-storage";
import { nodeAtPath } from "@/lib/tree/tree-state";
import { useFilesState } from "@/features/files/files-store";
import { FileIcon } from "@/features/files/file-icon";
import { showsAgentEdit } from "@/features/files/review";
import { agentDisplayName } from "./agents";
import { ApprovalCard, ApprovalOutcomeRow } from "./approval-card";
import { ChatMarkdown } from "./chat-markdown";
import { baseName, firstName, folderLabel, timeLeft, usageLine } from "./format";
import { hasText, isRunActive, type RunState } from "./run-state";
import type { ApprovalDecision } from "./run-types";
import { ToolSteps } from "./tool-steps";
import { useNow } from "./use-now";
import { useRun, useRunsStore } from "./use-runs";

/*
 * One agent run in a chat (W04 to W06): the agent and whose access it works with, then what it
 * wrote, its tool steps and its approval cards in the order they happened, and, once it ends,
 * the files it changed (each opens in the editor with Keep and Rewind) and what it used.
 */

export interface RunViewProps {
  runId: string;
  /** The agent's saved messages, shown until the run's events load or when they can't be read. */
  replies: readonly Message[];
  /** For a run that hasn't said which agent it is yet. */
  fallbackAgent: { id: string; name: string } | null;
  workspaceId: string;
  viewerId: string;
  /** Read the run's events live until it ends: the newest run in the chat. */
  live: boolean;
  /** The approval whose reason field is open (the panel routes ⌘⌫ to it). */
  denyingId: string | null;
  onDenyingChange: (approvalId: string | null) => void;
  /** Opens a workspace path in the editor. */
  openPath: (path: string) => void;
}

export function RunView({ runId, replies, fallbackAgent, workspaceId, viewerId, live, denyingId, onDenyingChange, openPath }: RunViewProps) {
  const run = useRun(runId, { follow: live });
  const store = useRunsStore();
  const agentId = run.run?.agent.id ?? replies[0]?.author.agent?.id ?? fallbackAgent?.id ?? null;
  const agentName = agentDisplayName(agentId, run.run?.agent.name ?? replies[0]?.author.agent?.name ?? fallbackAgent?.name ?? "Agent");
  const personName = run.run?.startedBy.name ?? replies[0]?.author.name ?? "";
  const active = isRunActive(run);

  const decide = (approvalId: string, decision: ApprovalDecision, message?: string) => {
    store
      .decide(runId, approvalId, decision, { message, by: { userId: viewerId, name: "" } })
      .then(() => onDenyingChange(null))
      .catch((error: unknown) => toast.error("Couldn't answer", { description: errorText(error) }));
  };

  if (run.hidden) return <HiddenRun run={run} agentName={agentName} personName={personName} />;

  const loaded = run.lastSeq > 0;
  return (
    <article aria-label={`${agentName} for ${firstName(personName) || "you"}`} className="flex flex-col gap-2.5">
      <header className="flex items-center gap-2">
        <AgentTile size="sm" variant={run.status === "stopped" || run.status === "failed" ? "muted" : "default"} />
        <span className="text-sm font-semibold text-foreground">{agentName}</span>
        {personName ? <span className="text-xs text-muted-foreground">for {firstName(personName)}</span> : null}
      </header>

      {loaded
        ? run.blocks.map((block) => {
            if (block.kind === "steps") return <ToolSteps key={block.key} steps={block.steps} run={run} viewerId={viewerId} />;
            if (block.kind === "text") {
              if (block.hidden) return <HiddenLine key={block.key} sources={block.hidden} />;
              return block.text.trim() ? <ChatMarkdown key={block.key} text={block.text} /> : null;
            }
            const approval = run.approvals[block.approvalId];
            if (!approval) return null;
            // Once answered, the step it held says how it went ("Created version 1", "Denied by you").
            if (approval.status !== "pending" && Object.values(run.stepApproval).includes(approval.id)) return null;
            return (
              <ApprovalBlock
                key={block.key}
                approval={approval}
                run={run}
                agentId={agentId ?? ""}
                agentName={agentName}
                viewerId={viewerId}
                denying={denyingId === approval.id}
                onDenyingChange={(denying) => onDenyingChange(denying ? approval.id : null)}
                onDecide={(decision, message) => decide(approval.id, decision, message)}
              />
            );
          })
        : replies.map((reply) => <ChatMarkdown key={reply.id} text={reply.content} />)}

      {active && !run.blocks.some((block) => block.kind !== "text" || block.text.trim()) ? (
        run.status === "queued" ? (
          <span className="flex items-center gap-2 text-xs text-muted-foreground">
            <RunStatusIcon status="queued" />
            Queued, waiting for {agentName} to start
          </span>
        ) : (
          <span className="flex items-center gap-2 text-xs text-agent-foreground">
            <Spinner className="size-3" />
            Working
          </span>
        )
      ) : null}

      {active && run.stream === "reconnecting" ? (
        <span className="flex items-center gap-1.5 text-xs text-muted-foreground" role="status">
          <HugeiconsIcon icon={ArrowReloadHorizontalIcon} strokeWidth={1.75} aria-hidden className="size-3.5" />
          Connection lost. Reconnecting
        </span>
      ) : null}

      <RunEnd run={run} viewerId={viewerId} workspaceId={workspaceId} openPath={openPath} />
    </article>
  );
}

function errorText(error: unknown): string {
  return error instanceof Error ? error.message : "Try again.";
}

function HiddenLine({ sources }: { sources: readonly string[] }) {
  return (
    <p className="flex items-center gap-1.5 text-sm text-muted-foreground">
      <HugeiconsIcon icon={LockKeyIcon} strokeWidth={1.75} aria-hidden className="size-3.5 shrink-0" />
      Hidden{sources.length ? `: used ${sources.join(", ")}` : ""}
    </p>
  );
}

function ApprovalBlock({
  approval,
  run,
  agentId,
  agentName,
  viewerId,
  denying,
  onDenyingChange,
  onDecide,
}: {
  approval: NonNullable<RunState["approvals"][string]>;
  run: RunState;
  agentId: string;
  agentName: string;
  viewerId: string;
  denying: boolean;
  onDenyingChange: (denying: boolean) => void;
  onDecide: (decision: ApprovalDecision, message?: string) => void;
}) {
  const now = useNow(1_000, approval.status === "pending" && Boolean(approval.expiresAt));
  const expired = approval.status === "pending" && Boolean(approval.expiresAt) && timeLeft(approval.expiresAt, now) === null;
  if (approval.status !== "pending" || expired) {
    return <ApprovalOutcomeRow approval={approval} by={run.decidedBy[approval.id]} viewerId={viewerId} expired={expired} />;
  }
  return (
    <ApprovalCard
      approval={approval}
      agentId={agentId}
      agentName={agentName}
      viewerId={viewerId}
      deciding={run.deciding[approval.id]}
      denying={denying}
      onDenyingChange={onDenyingChange}
      onDecide={onDecide}
    />
  );
}

/** How the run ended: the reason it failed or stopped, the files it changed, what it used. */
function RunEnd({ run, viewerId, workspaceId, openPath }: { run: RunState; viewerId: string; workspaceId: string; openPath: (path: string) => void }) {
  if (!run.ended && run.status !== "stopped" && run.status !== "failed") return null;
  const startedAt = run.run?.startedAt ? new Date(run.run.startedAt).getTime() : null;
  const finishedAt = run.run?.finishedAt ? new Date(run.run.finishedAt).getTime() : null;
  const usage = run.ended ? usageLine(run.usage, startedAt && finishedAt ? finishedAt - startedAt : null) : "";
  const wroteText = hasText(run);

  return (
    <div className="flex flex-col gap-2">
      {run.status === "failed" && run.error ? (
        <p className="flex items-start gap-2 text-sm text-destructive">
          <HugeiconsIcon icon={AlertCircleIcon} strokeWidth={1.75} aria-hidden className="mt-px size-4 shrink-0" />
          <span>{run.error}</span>
        </p>
      ) : null}
      {run.status === "stopped" ? (
        <p className="flex items-center gap-2 text-xs text-muted-foreground">
          <RunStatusIcon status="stopped" />
          <span>{stoppedLine(run, viewerId)}</span>
        </p>
      ) : null}
      {run.status === "finished" && !wroteText && run.summary ? <p className="text-sm leading-5 text-foreground">{run.summary}</p> : null}
      {run.conflicts.length > 0 ? (
        <p className="flex items-start gap-2 text-xs text-warning">
          <HugeiconsIcon icon={Alert02Icon} strokeWidth={1.75} aria-hidden className="mt-px size-3.5 shrink-0" />
          <span>
            Not saved, because someone else changed {run.conflicts.length === 1 ? "it" : "them"} during the run:{" "}
            {run.conflicts.map(baseName).join(", ")}
          </span>
        </p>
      ) : null}
      {run.changedFiles.length > 0 ? <ChangedFiles paths={run.changedFiles} workspaceId={workspaceId} openPath={openPath} /> : null}
      {usage ? <span className="text-xs text-muted-foreground">{usage}</span> : null}
    </div>
  );
}

function stoppedLine(run: RunState, viewerId: string): string {
  const summary = run.summary ?? "";
  // A budget stop says why in its summary; a person's stop says who.
  if (/limit/i.test(summary)) return summary;
  if (run.stoppedBy) return run.stoppedBy.userId === viewerId ? "Stopped by you" : `Stopped by ${firstName(run.stoppedBy.name)}`;
  return summary || "Stopped";
}

/** The files a run changed. Each opens in the editor, where Keep and Rewind wait for the agent's changes. */
function ChangedFiles({ paths, workspaceId, openPath }: { paths: readonly string[]; workspaceId: string; openPath: (path: string) => void }) {
  const tree = useTreeState();
  const files = useFilesState(workspaceId);
  return (
    <div className="flex flex-wrap items-center gap-1.5">
      <span className="pr-0.5 text-xs text-muted-foreground">Changed</span>
      {paths.map((path) => {
        const node = tree.loaded ? nodeAtPath(tree, path) : undefined;
        const gone = tree.loaded && !node;
        const review = node ? showsAgentEdit(node, files.kept[node.id] ?? null) : false;
        return (
          <Tooltip key={path}>
            <TooltipTrigger
              render={
                <button
                  type="button"
                  disabled={gone}
                  onClick={() => openPath(path)}
                  className={cn(
                    "flex h-[22px] max-w-64 items-center gap-1.5 rounded-sm border border-border bg-muted pr-1.5 pl-1.5 text-sm text-foreground transition-colors outline-none hover:bg-accent focus-visible:border-border-focus disabled:text-muted-foreground",
                  )}
                />
              }
            >
              <FileIcon name={baseName(path)} strokeWidth={1.75} className="size-3.5 shrink-0" />
              <span className="truncate">{baseName(path)}</span>
              {review ? <span aria-label="Waiting for Keep or Rewind" className="size-1.5 shrink-0 rounded-full bg-agent" /> : null}
            </TooltipTrigger>
            <TooltipContent side="top">
              {gone ? "Not in the workspace any more" : review ? `Review in ${folderLabel(path) || "the editor"}` : folderLabel(path) || path}
            </TooltipContent>
          </Tooltip>
        );
      })}
    </div>
  );
}

/** Someone else's chat run, seen by an owner or admin: that it exists, its status and cost, and Stop. */
function HiddenRun({ run, agentName, personName }: { run: RunState; agentName: string; personName: string }) {
  const store = useRunsStore();
  const status = run.status ?? "queued";
  const active = isRunActive(run);
  const cost = run.run?.usage.costCents;
  return (
    <RunList>
      <RunRow
        agentName={agentName}
        startedFor={firstName(personName)}
        status={status}
        activity={`Only ${firstName(personName) || "its person"} can see what it does`}
        meta={
          active ? (
            <Button
              size="sm"
              variant="ghost"
              loading={run.stopping}
              onClick={() =>
                void store.stop(run.runId).catch((error: unknown) => toast.error("Couldn't stop the run", { description: errorText(error) }))
              }
            >
              Stop
            </Button>
          ) : typeof cost === "number" && cost > 0 ? (
            `$${(cost / 100).toFixed(2)}`
          ) : undefined
        }
      />
    </RunList>
  );
}
