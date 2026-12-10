import { useQuery } from "@tanstack/react-query";
import { useState } from "react";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@otterflo/ui/components/alert-dialog";
import { Button } from "@otterflo/ui/components/button";
import { toast } from "@otterflo/ui/components/sonner";
import { ArrowTurnBackwardIcon, HugeiconsIcon, TickDouble02Icon } from "@otterflo/ui/lib/icons";
import { cn } from "@otterflo/ui/lib/utils";
import { agentDisplayName } from "@/lib/agents";
import { useActiveWorkspace } from "@/lib/api/use-workspace";
import { isApiError } from "@/lib/http/errors";
import { leadRunQuery, useLeadAgents, useReviewAll, type ReviewAllResult } from "./api";
import { runSwarmFields } from "./parse";
import { isHiddenHelper, type Helper, type HelperRow } from "./types";
import { agentsText, filesLeft, reviewAllNote, reviewAllQuestion } from "./words";

/*
 * Review all ("What people see"): Keep all and Rewind all for every file a lead and the subagents
 * it started changed, beside each one's own review. The confirm lists them with their file counts.
 * Keep all also moves their tasks in review to Done; Rewind all moves them to Canceled. Files
 * someone changed since are left as they are, and repo work goes through its pull requests.
 */

export interface ReviewAllLine {
  key: string;
  label: string;
  detail: string | null;
  files: number;
}

const filesText = (count: number) => `${count} ${count === 1 ? "file" : "files"}`;

/** The confirm's lines: the lead's own files, then each agent with files left to review. */
export function reviewAllLines(leadAgent: string, leadFiles: number, rows: readonly HelperRow[]): ReviewAllLine[] {
  const lines: ReviewAllLine[] = [];
  if (leadFiles > 0) lines.push({ key: "lead", label: leadAgent, detail: "this run", files: leadFiles });
  for (const row of rows) {
    if (isHiddenHelper(row)) continue;
    const left = filesLeft(row.review);
    if (left > 0) lines.push({ key: row.helper, label: `${row.task.id} ${row.task.title}`, detail: agentDisplayName(row.agent), files: left });
  }
  return lines;
}

/** What Review all did, in a line: "Kept 9 files · 2 changed since, left as they are". */
export function reviewAllOutcome(decision: "keep" | "rewind", result: ReviewAllResult): string {
  const done = result.files.filter((file) => file.result === (decision === "keep" ? "kept" : "rewound")).length;
  const left = result.files.filter((file) => file.result === "conflict").length;
  const head = `${decision === "keep" ? "Kept" : "Rewound"} ${filesText(done)}`;
  return left ? `${head} · ${filesText(left)} changed since, left as they are` : head;
}

export function ReviewAllList({ lines }: { lines: readonly ReviewAllLine[] }) {
  return (
    <ul aria-label="What it reviews" className="flex max-h-56 flex-col overflow-y-auto rounded-md border border-border">
      {lines.map((line) => (
        <li key={line.key} className="flex h-8 items-center gap-2 border-b border-border px-2.5 text-xs last:border-b-0">
          <span className="min-w-0 flex-1 truncate text-foreground">{line.label}</span>
          {line.detail ? <span className="shrink-0 text-muted-foreground">{line.detail}</span> : null}
          <span className="w-14 shrink-0 text-right text-muted-foreground tabular-nums">{filesText(line.files)}</span>
        </li>
      ))}
    </ul>
  );
}

export interface ReviewAllBarViewProps {
  leadAgent: string;
  lines: readonly ReviewAllLine[];
  agents: number;
  busy: "keep" | "rewind" | null;
  onReview: (decision: "keep" | "rewind") => void;
  className?: string;
}

/** The bar beside a lead's own review, and the confirm it opens. */
export function ReviewAllBarView({ leadAgent, lines, agents, busy, onReview, className }: ReviewAllBarViewProps) {
  const [confirm, setConfirm] = useState<"keep" | "rewind" | null>(null);
  const files = lines.reduce((sum, line) => sum + line.files, 0);
  if (agents === 0 || files === 0) return null;
  return (
    <div className={cn("flex h-11 w-full items-center gap-2 rounded-xl border border-border bg-sidebar pr-2 pl-3", className)}>
      <span className="min-w-0 flex-1 truncate text-sm text-muted-foreground">
        {leadAgent} and its {agentsText(agents)} changed {filesText(files)}
      </span>
      <Button variant="ghost" disabled={busy !== null} loading={busy === "rewind"} onClick={() => setConfirm("rewind")}>
        <HugeiconsIcon icon={ArrowTurnBackwardIcon} strokeWidth={1.75} data-icon="inline-start" className="size-3.5" />
        Rewind all
      </Button>
      <Button variant="outline" disabled={busy !== null} loading={busy === "keep"} onClick={() => setConfirm("keep")}>
        <HugeiconsIcon icon={TickDouble02Icon} strokeWidth={1.75} data-icon="inline-start" className="size-3.5" />
        Keep all
      </Button>
      <AlertDialog open={confirm !== null} onOpenChange={(open) => !open && setConfirm(null)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>{confirm ? reviewAllQuestion(confirm, leadAgent, agents) : ""}</AlertDialogTitle>
            <AlertDialogDescription>{confirm ? reviewAllNote(confirm) : ""}</AlertDialogDescription>
          </AlertDialogHeader>
          <ReviewAllList lines={lines} />
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <AlertDialogAction
              variant={confirm === "rewind" ? "destructive" : "default"}
              shortcut={confirm === "rewind" ? "mod+backspace" : "mod+enter"}
              onClick={() => {
                const decision = confirm;
                setConfirm(null);
                if (decision) onReview(decision);
              }}
            >
              {confirm === "rewind" ? "Rewind all" : "Keep all"}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}

/**
 * Review all for a lead run (a task lead's review section, the Inbox's review row). Nothing for a
 * run that started no agents, or whose agents left nothing to review. `leadFiles`: the lead's own
 * files still waiting, as its review counts them.
 */
export function ReviewAllBar({ run, leadFiles, className }: { run: { id: string; agent: { id: string; name: string } } & object; leadFiles: number; className?: string }) {
  const { workspace } = useActiveWorkspace();
  const leads = Boolean(runSwarmFields(run).swarm);
  const agents = useLeadAgents(run.id, { enabled: leads });
  const review = useReviewAll(workspace.id);
  const [busy, setBusy] = useState<"keep" | "rewind" | null>(null);
  if (!leads) return null;
  const leadAgent = agentDisplayName(run.agent);
  const withFiles = agents.rows.filter((row): row is Helper => !isHiddenHelper(row) && filesLeft(row.review) > 0);
  const onReview = (decision: "keep" | "rewind") => {
    setBusy(decision);
    review.mutate(
      { target: { runId: run.id }, decision },
      {
        onSuccess: (result) => toast.success(reviewAllOutcome(decision, result)),
        onError: (error) =>
          toast.error(decision === "keep" ? "Couldn't keep them" : "Couldn't rewind them", {
            description: isApiError(error, "conflict") ? "Some of its subagents are still working. Try again once they're done." : error instanceof Error ? error.message : undefined,
          }),
        onSettled: () => setBusy(null),
      },
    );
  };
  return <ReviewAllBarView leadAgent={leadAgent} lines={reviewAllLines(leadAgent, leadFiles, agents.rows)} agents={withFiles.length} busy={busy} onReview={onReview} className={className} />;
}

/** The Inbox's review row, selected: Review all, when its run started agents. */
export function InboxReviewAll({ runId, leadFiles }: { runId: string; leadFiles: number }) {
  const run = useQuery(leadRunQuery(runId));
  if (!run.data || !runSwarmFields(run.data).swarm) return null;
  return (
    <div role="listitem" aria-label="Review all" className="border-b border-border bg-muted px-4 pb-3 pl-14">
      <ReviewAllBar run={{ ...run.data, agent: run.data.agent ?? { id: "", name: "" } }} leadFiles={leadFiles} />
    </div>
  );
}
