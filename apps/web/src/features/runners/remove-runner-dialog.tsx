import { useRef, type ReactNode } from "react";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@otterflo/ui/components/alert-dialog";
import { toast } from "@otterflo/ui/components/sonner";
import { DatabaseIcon, HugeiconsIcon, Key01Icon, RecordIcon } from "@otterflo/ui/lib/icons";
import { agentDisplayName } from "@/lib/agents";
import type { Run } from "@/features/chats/run-types";
import type { Source } from "@/features/sources/api";
import { useRemoveRunner } from "./api";
import { tokenPreview } from "./status";
import type { Runner } from "./types";

/*
 * Remove a runner: what ends now (its runs), what waits (its databases, unreachable until
 * they get another runner or a connection) and what stops (its token). Cancel Esc, Remove ⌘⌫.
 */

const runName = (run: Run) => (run.taskId ? `${run.taskId} · ${agentDisplayName(run.agent)}` : `${agentDisplayName(run.agent)} in a chat`);

export function RemoveRunnerDialog({
  open,
  onOpenChange,
  runner,
  workspaceId,
  activeRuns,
  sources,
  onRemoved,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  runner: Runner;
  workspaceId: string;
  /** Its runs that are queued, running or waiting, as far as the page knows them. */
  activeRuns: readonly Run[];
  sources: readonly Source[];
  onRemoved: () => void;
}) {
  const remove = useRemoveRunner(workspaceId);
  // Keep what was shown while the dialog closes, after the runner is gone from the list.
  const shown = useRef({ runner, activeRuns, sources });
  if (open) shown.current = { runner, activeRuns, sources };
  const current = shown.current;
  const runs = Math.max(current.runner.activeRuns, current.activeRuns.length);
  const own = current.sources.filter((source) => !source.runner || source.runner.id === current.runner.id);

  return (
    <AlertDialog open={open} onOpenChange={onOpenChange}>
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>Remove {current.runner.name}?</AlertDialogTitle>
        </AlertDialogHeader>
        <ul className="flex flex-col gap-3">
          {runs > 0 ? (
            <Consequence icon={<HugeiconsIcon icon={RecordIcon} strokeWidth={1.75} className="size-4 text-muted-foreground" />} title={`Its ${runs === 1 ? "run" : `${runs} runs`} ${runs === 1 ? "ends" : "end"} now`}>
              {current.activeRuns.length ? [...current.activeRuns.slice(0, 3).map(runName), ...(runs > 3 ? [`${runs - 3} more`] : [])].join(" · ") : "Queued and running alike"}
            </Consequence>
          ) : null}
          {own.map((source) => (
            <Consequence
              key={source.id}
              icon={<HugeiconsIcon icon={DatabaseIcon} strokeWidth={1.75} className="size-4 text-muted-foreground" />}
              title={`${source.name} becomes unreachable`}
            >
              Until you give it another runner or a connection
            </Consequence>
          ))}
          <Consequence icon={<HugeiconsIcon icon={Key01Icon} strokeWidth={1.75} className="size-4 text-muted-foreground" />} title={`Its token ${tokenPreview(current.runner.tokenStart)} stops working at once`}>
            To bring the machine back, add it again.
          </Consequence>
        </ul>
        <AlertDialogFooter>
          <AlertDialogCancel shortcut="escape">Cancel</AlertDialogCancel>
          <AlertDialogAction
            variant="destructive"
            shortcut="mod+backspace"
            loading={remove.isPending}
            onClick={() =>
              remove.mutate(current.runner.id, {
                onSuccess: () => {
                  onOpenChange(false);
                  onRemoved();
                },
                onError: (error) => toast.error("Couldn't remove the runner", { description: error.message }),
              })
            }
          >
            Remove runner
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}

function Consequence({ icon, title, children }: { icon: ReactNode; title: string; children: ReactNode }) {
  return (
    <li className="flex gap-2.5">
      <span aria-hidden className="flex h-5 w-4 shrink-0 items-center justify-center">
        {icon}
      </span>
      <span className="flex min-w-0 flex-col gap-0.5">
        <span className="text-sm font-medium text-foreground">{title}</span>
        <span className="text-xs wrap-anywhere text-muted-foreground">{children}</span>
      </span>
    </li>
  );
}
