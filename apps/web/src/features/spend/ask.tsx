import { useMutation, useQuery, useQueryClient, type QueryClient } from "@tanstack/react-query";
import { useEffect, useSyncExternalStore } from "react";
import { Button } from "@otterflo/ui/components/button";
import { ShortcutScope } from "@otterflo/ui/components/kbd";
import { toast } from "@otterflo/ui/components/sonner";
import { Cancel01Icon, Clock01Icon, HugeiconsIcon, Tick02Icon, UnavailableIcon } from "@otterflo/ui/lib/icons";
import { cn } from "@otterflo/ui/lib/utils";
import { useActiveWorkspace } from "@/lib/api/use-workspace";
import { budgetsQuery } from "./api";
import { budgetAllowsRuns, budgetNotes, budgetNoteText } from "./budget-notes";
import { BudgetGauge } from "./spend-bits";
import {
  askerPossessive,
  budgetRefusal,
  refusalDetail,
  refusalTitle,
  runSpendQuery,
  scopeLabel,
  spendRequestKeys,
  spendRequestsApi,
  stoppedByBudget,
  type AskInput,
  type BudgetRefusal,
  type SpendRequest,
} from "./requests";

/*
 * Asking to go over a budget, where a run is refused (W44): the refusal in the task's start
 * popover with Ask to go over, the same offer when a chat message's run is refused, and Ask to
 * carry on under a run a budget stopped. Owners and admins answer in their Inbox
 * (./inbox-rows.tsx).
 */

const WAITING = "Owners and admins see it in their Inbox. It starts as soon as one of them allows it.";

/** Sends a request to go over, and refreshes what shows requests. */
export function useAskToGoOver() {
  const { workspace } = useActiveWorkspace();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (input: AskInput) => spendRequestsApi.ask(workspace.id, input),
    onSettled: () => void queryClient.invalidateQueries({ queryKey: spendRequestKeys.all(workspace.id) }),
  });
}

/** The refusal, as the start popover shows it (W44 · run refused). */
export function BudgetRefusedPanel({ refusal, className }: { refusal: BudgetRefusal; className?: string }) {
  return (
    <div role="alert" className={cn("flex items-start gap-2.5 border-y border-destructive/20 bg-destructive/6 px-3 pt-3 pb-2.5 dark:bg-destructive/10", className)}>
      <BudgetGauge percent={100} level="spent" className="mt-px" />
      <div className="flex min-w-0 flex-1 flex-col gap-1">
        <p className="text-sm font-semibold text-foreground">{refusalTitle(refusal)}</p>
        <p className="text-xs leading-[17px] text-foreground">{refusalDetail(refusal)}</p>
      </div>
      <span className="flex h-4.5 shrink-0 items-center rounded-[5px] border border-destructive/20 bg-background px-1.5 text-2xs font-medium text-destructive">
        {scopeLabel(refusal.budget.scope)}
      </span>
    </div>
  );
}

/** Ask to go over (⌘↵), in place of a refused start's primary button. */
export function AskToGoOverButton({ input, onAsked, label = "Ask to go over" }: { input: AskInput; onAsked?: (request: SpendRequest) => void; label?: string }) {
  const ask = useAskToGoOver();
  return (
    <Button
      shortcut="mod+enter"
      loading={ask.isPending}
      onClick={() =>
        ask.mutate(input, {
          onSuccess: (request) => {
            toast.success("Asked to go over the budget", { description: WAITING });
            onAsked?.(request);
          },
          onError: (error) => toast.error("Couldn't ask", { description: error instanceof Error ? error.message : undefined }),
        })
      }
    >
      {label}
    </Button>
  );
}

/**
 * When a start failed because a budget is spent and its person can ask, says so with Ask to go
 * over in the toast, and answers true. Anything else answers false, for the caller to handle.
 */
export function offerToAsk(error: unknown, context: { workspaceId: string; queryClient: QueryClient; input: AskInput }): boolean {
  const refusal = budgetRefusal(error);
  if (!refusal) return false;
  toast.error(refusalTitle(refusal), {
    description: refusalDetail(refusal),
    duration: 15_000,
    action: {
      label: "Ask to go over",
      onClick: () => {
        spendRequestsApi
          .ask(context.workspaceId, context.input)
          .then(() => toast.success("Asked to go over the budget", { description: WAITING }))
          .catch((caught: unknown) => toast.error("Couldn't ask", { description: caught instanceof Error ? caught.message : undefined }))
          .finally(() => void context.queryClient.invalidateQueries({ queryKey: spendRequestKeys.all(context.workspaceId) }));
      },
    },
  });
  return true;
}

/**
 * When a chat message's run is refused because a monthly budget is spent, keeps the note above
 * that chat's composer (./budget-notes.ts) and answers true. Anything else answers false.
 */
export function noteBudgetRefusal(error: unknown, context: { workspaceId: string; input: Extract<AskInput, { chat: unknown }> }): boolean {
  const refusal = budgetRefusal(error);
  if (!refusal) return false;
  budgetNotes(context.workspaceId).set(context.input.chat.chatId, { refusal, input: context.input });
  return true;
}

/**
 * Above a chat's composer after a budget refused its run (W44): the budget is spent until it
 * resets, the person can still write, and a new run needs an OK. Ask to go over sends the refused
 * start through the same flow as everywhere (`useAskToGoOver`). The note goes once they ask, once
 * they dismiss it, or once the budget lets runs start again (checked every 30 seconds).
 */
export function ChatBudgetNote({ workspaceId, chatId, className }: { workspaceId: string; chatId: string | null; className?: string }) {
  const notes = budgetNotes(workspaceId);
  useSyncExternalStore(notes.subscribe, notes.getVersion, notes.getVersion);
  const note = notes.get(chatId);
  const budgets = useQuery({ ...budgetsQuery(workspaceId), enabled: Boolean(note), refetchInterval: note ? 30_000 : false, retry: false });
  const ask = useAskToGoOver();
  const allows = note ? budgetAllowsRuns(note, budgets.data?.budgets) : false;
  useEffect(() => {
    if (chatId && allows) notes.clear(chatId);
  }, [allows, chatId, notes]);
  if (!note || !chatId || allows) return null;
  return (
    <div role="status" className={cn("flex min-h-6 items-center gap-1.5 px-1 pb-2 text-xs text-muted-foreground", className)}>
      <BudgetGauge percent={100} level="spent" className="size-[13px]" />
      <span className="min-w-0 flex-1">{budgetNoteText(note)}</span>
      <Button
        variant="ghost"
        size="sm"
        loading={ask.isPending}
        onClick={() =>
          ask.mutate(note.input, {
            onSuccess: () => {
              toast.success("Asked to go over the budget", { description: WAITING });
              notes.clear(chatId);
            },
            onError: (error) => toast.error("Couldn't ask", { description: error instanceof Error ? error.message : undefined }),
          })
        }
        className="shrink-0"
      >
        Ask to go over
      </Button>
      <Button variant="ghost" size="icon-sm" aria-label="Dismiss" onClick={() => notes.clear(chatId)} className="shrink-0">
        <HugeiconsIcon icon={Cancel01Icon} strokeWidth={1.75} />
      </Button>
    </div>
  );
}

/**
 * Under a run a budget stopped (W44 · run stopped mid-way), for its person: Ask to carry on, or
 * where the request stands. Allowed, the run carries on in a new run.
 */
export function BudgetStopNotice({
  runId,
  summary,
  startedBy,
  viewerId,
  className,
}: {
  runId: string;
  summary: string | null | undefined;
  /** The person the run acts for: only they can ask. */
  startedBy: string | null | undefined;
  viewerId: string;
  className?: string;
}) {
  // Most stops aren't a budget's, or aren't the viewer's: nothing to load for them.
  if (!startedBy || startedBy !== viewerId || !stoppedByBudget(summary)) return null;
  return <CarryOn runId={runId} className={className} />;
}

function CarryOn({ runId, className }: { runId: string; className?: string }) {
  const { workspace } = useActiveWorkspace();
  const state = useQuery(runSpendQuery(workspace.id, runId));
  const ask = useAskToGoOver();
  const spend = state.data;
  if (!spend?.refusedBy) return null;
  const request = spend.request;
  const waiting = request?.status === "pending";
  const answered = request && request.status !== "pending" ? request : null;
  const canAsk = spend.requestable && !waiting && !(answered && (answered.status === "allowed" || answered.status === "raised"));

  return (
    <ShortcutScope className={cn("flex min-h-8 items-center gap-2 text-xs text-muted-foreground", className)}>
      {waiting ? (
        <>
          <HugeiconsIcon icon={Clock01Icon} strokeWidth={1.75} aria-hidden className="size-3.5 shrink-0" />
          <span className="min-w-0 flex-1 truncate">Asked to carry on. It starts again as soon as an owner or admin allows it.</span>
        </>
      ) : answered?.status === "allowed" || answered?.status === "raised" ? (
        <>
          <HugeiconsIcon icon={Tick02Icon} strokeWidth={2} aria-hidden className="size-3.5 shrink-0 text-success" />
          <span className="min-w-0 flex-1 truncate">
            {answered.decidedBy?.name.split(/\s+/)[0] ?? "An owner"} {answered.status === "allowed" ? "allowed it" : "raised the budget"}
            {answered.startedRunId ? ": it carries on in a new run." : `, but it couldn't start again: ${answered.startError ?? "try again"}.`}
          </span>
        </>
      ) : (
        <>
          {answered?.status === "denied" || answered?.status === "expired" ? (
            <HugeiconsIcon icon={UnavailableIcon} strokeWidth={1.75} aria-hidden className="size-3.5 shrink-0" />
          ) : null}
          <span className="min-w-0 flex-1 truncate">
            {answered?.status === "denied"
              ? `${answered.decidedBy?.name.split(/\s+/)[0] ?? "An owner"} didn't let it go over.`
              : answered?.status === "expired"
                ? "Nobody answered within 7 days."
                : `An owner or admin can let it carry on past ${askerPossessive(spend.refusedBy)} budget.`}
          </span>
        </>
      )}
      {canAsk ? (
        <Button
          size="sm"
          shortcut="mod+enter"
          loading={ask.isPending}
          onClick={() =>
            ask.mutate(
              { runId },
              {
                onSuccess: () => toast.success("Asked to carry on", { description: WAITING }),
                onError: (error) => toast.error("Couldn't ask", { description: error instanceof Error ? error.message : undefined }),
              },
            )
          }
        >
          {answered ? "Ask again" : "Ask to carry on"}
        </Button>
      ) : null}
    </ShortcutScope>
  );
}

