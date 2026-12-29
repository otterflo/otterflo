import { useState, type ReactNode } from "react";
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
import { toast } from "@otterflo/ui/components/sonner";
import { CUT, showCutText } from "@otterflo/ui/lib/cut-text";
import { useActiveWorkspace } from "@/lib/api/use-workspace";
import type { RunState } from "@/features/chats/run-state";
import { AgentMark } from "./agent-mark";
import { useLeadAgents, useStopAgents } from "./api";
import { liveRows } from "./events";
import { runSwarmFields } from "./parse";
import { helperKey, isHiddenHelper, type HelperRow } from "./types";
import { hiddenRowText, isGoing, rowWords, stopQuestion, type RowPerson } from "./words";

/*
 * The stop confirm ("What people see"): stopping a lead stops the subagents it started too, so its
 * Stop asks first, "Stop Claude Code and the 3 subagents it started?", listing the ones going.
 * Their saved work stays. A lead with no subagent going stops at once, as any run does.
 */

/** The confirm's list: each agent going, with its task and how it stands. */
export function StopConfirmList({ rows, person = null }: { rows: readonly HelperRow[]; person?: RowPerson | null }) {
  return (
    <ul aria-label="Subagents that stop" className="flex min-w-0 flex-col rounded-lg border border-line-raised py-1">
      {rows.map((row) => (
        <li key={helperKey(row)} onPointerEnter={showCutText} className="flex min-h-8 min-w-0 items-center gap-2.5 px-3 text-sm">
          <AgentMark row={row} person={person} />
          {isHiddenHelper(row) ? (
            <span className="min-w-0 text-muted-foreground">{hiddenRowText(row.team)}</span>
          ) : (
            <>
              <span {...CUT} className="min-w-0 flex-1 truncate">
                <span className="text-muted-foreground tabular-nums">{row.task.id}</span> {row.task.title}
              </span>
              {row.state === "working" ? null : <span className="shrink-0 text-[12px] leading-4 text-muted-foreground">{rowWords(row, person).label}</span>}
            </>
          )}
        </li>
      ))}
    </ul>
  );
}

export interface StopConfirm {
  /**
   * Stop asked for: with agents going, the confirm opens; with none, it stops now. `stop`: the
   * caller's own stop (a chat keeps its run's state); without one, the lead is stopped here.
   */
  request: (stop?: () => void | Promise<unknown>) => void;
  dialog: ReactNode;
  stopping: boolean;
}

/** The stop confirm for a lead, with the agents it started (`rows`, as its card has them). `person`: whom their cards wait for. */
export function useStopConfirm({ runId, leadAgent, rows, person }: { runId: string | null | undefined; leadAgent: string; rows: readonly HelperRow[]; person?: RowPerson | null }): StopConfirm {
  const { workspace } = useActiveWorkspace();
  const stopAgents = useStopAgents(workspace.id);
  const [open, setOpen] = useState<{ stop?: () => void | Promise<unknown> } | null>(null);
  const going = rows.filter((row) => isGoing(row.state));

  const stopNow = (stop?: () => void | Promise<unknown>) => {
    if (typeof stop === "function") {
      void Promise.resolve(stop()).catch(() => undefined);
      return;
    }
    if (!runId) return;
    stopAgents.mutate(
      { runId },
      { onError: (error) => toast.error(`Couldn't stop ${leadAgent}`, { description: error instanceof Error ? error.message : undefined }) },
    );
  };

  const request = (stop?: () => void | Promise<unknown>) => {
    const own = typeof stop === "function" ? stop : undefined;
    if (going.length === 0) stopNow(own);
    else setOpen({ stop: own });
  };

  const dialog = (
    <AlertDialog open={open !== null} onOpenChange={(next) => !next && setOpen(null)}>
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>{stopQuestion(leadAgent, going.length)}</AlertDialogTitle>
          <AlertDialogDescription>Their saved work stays, on their tasks.</AlertDialogDescription>
        </AlertDialogHeader>
        <StopConfirmList rows={going} person={person} />
        <AlertDialogFooter>
          <AlertDialogCancel>Cancel</AlertDialogCancel>
          <AlertDialogAction
            variant="destructive"
            shortcut="mod+."
            onClick={() => {
              const stop = open?.stop;
              setOpen(null);
              stopNow(stop);
            }}
          >
            Stop all
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );

  return { request, dialog, stopping: stopAgents.isPending };
}

/** A chat's run: its Stop asks first while agents it started are going. */
export function useRunStopConfirm(run: Pick<RunState, "runId" | "run" | "swarm">): StopConfirm {
  const { me } = useActiveWorkspace();
  const leads = Boolean(runSwarmFields(run.run).swarm) || (run.swarm?.order.length ?? 0) > 0;
  const agents = useLeadAgents(run.runId || null, { enabled: leads, live: run.swarm });
  const rows = agents.rows.length ? agents.rows : liveRows(run.swarm);
  const by = run.run?.startedBy;
  return useStopConfirm({ runId: run.runId, leadAgent: run.run?.agent.name || "The agent", rows, person: by ? { name: by.name, isViewer: by.userId === me.user.id } : null });
}

/** A task's running run, by its id: its Stop asks first while agents it started are going. */
export function useTaskStopConfirm(runId: string | null | undefined, leadAgent: string, leads: boolean): StopConfirm {
  const agents = useLeadAgents(runId, { enabled: leads && Boolean(runId) });
  return useStopConfirm({ runId, leadAgent, rows: agents.rows });
}

/**
 * The same confirm for a lead stopped from outside its card (the Running list): `going` is how many
 * of its agents its row says go, until their list answers. Open while `runId` is set.
 */
export function LeadStopDialog({
  runId,
  leadAgent,
  going,
  onConfirm,
  onClose,
}: {
  runId: string | null;
  leadAgent: string;
  going: number;
  onConfirm: () => void;
  onClose: () => void;
}) {
  const agents = useLeadAgents(runId, { enabled: Boolean(runId) });
  const rows = agents.rows.filter((row) => isGoing(row.state));
  const count = agents.loaded && agents.rows.length ? rows.length : going;
  return (
    <AlertDialog open={runId !== null} onOpenChange={(next) => !next && onClose()}>
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>{stopQuestion(leadAgent, Math.max(count, 1))}</AlertDialogTitle>
          <AlertDialogDescription>Their saved work stays, on their tasks.</AlertDialogDescription>
        </AlertDialogHeader>
        {rows.length ? <StopConfirmList rows={rows} /> : null}
        <AlertDialogFooter>
          <AlertDialogCancel>Cancel</AlertDialogCancel>
          <AlertDialogAction
            variant="destructive"
            shortcut="mod+."
            onClick={() => {
              onClose();
              onConfirm();
            }}
          >
            Stop all
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}
