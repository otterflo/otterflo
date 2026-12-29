import { useState } from "react";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogMedia,
  AlertDialogTitle,
} from "@otterflo/ui/components/alert-dialog";
import { Button } from "@otterflo/ui/components/button";
import { toast } from "@otterflo/ui/components/sonner";
import { Spinner } from "@otterflo/ui/components/spinner";
import { Tooltip, TooltipContent, TooltipTrigger } from "@otterflo/ui/components/tooltip";
import { Alert02Icon, HugeiconsIcon, Undo02Icon } from "@otterflo/ui/lib/icons";
import { cn } from "@otterflo/ui/lib/utils";
import { undoRefusal, useFixUndo, useUndoTurn } from "./api";
import type { TurnUndo, UndoAbility } from "./types";
import { undoLine, undoQuestion } from "./words";

/*
 * Undo this turn (contracts/git-changes.md, "Undo this turn"): the button with its confirmation,
 * and the line that says how the undo went. Only the run's person may press it; anyone else sees
 * it disabled with why, and someone else's run hides it.
 */

export interface UndoTarget {
  runId: string;
  turn: number;
  mountId: string;
  repo: string;
  branch: string;
  /** Files the turn changed, for the confirmation. */
  files: number;
}

export function UndoTurnButton({ target, ability, hidden = false }: { target: UndoTarget; ability: UndoAbility; hidden?: boolean }) {
  const [asking, setAsking] = useState(false);
  if (hidden) return null;
  const button = (
    <Button variant="ghost" disabled={!ability.allowed} onClick={() => setAsking(true)} className="pr-2.5 pl-2">
      <HugeiconsIcon icon={Undo02Icon} strokeWidth={1.8} data-icon="inline-start" aria-hidden className="size-3.5" />
      Undo this turn
    </Button>
  );
  return (
    <>
      {ability.allowed || !ability.reason ? (
        button
      ) : (
        <Tooltip>
          <TooltipTrigger render={<span tabIndex={0} className="inline-flex" />}>{button}</TooltipTrigger>
          <TooltipContent>{ability.reason}</TooltipContent>
        </Tooltip>
      )}
      <UndoTurnDialog target={target} mode={ability.mode} open={asking} onOpenChange={setAsking} />
    </>
  );
}

/** What is asked before a turn is undone, for the button and for a card's menu. */
export function UndoTurnDialog({ target, mode, open, onOpenChange }: { target: UndoTarget; mode: UndoAbility["mode"]; open: boolean; onOpenChange: (open: boolean) => void }) {
  const undo = useUndoTurn(target.runId, target.turn, target.mountId);
  const question = undoQuestion({ repo: target.repo, branch: target.branch, mode: mode ?? "revert", files: target.files });
  return (
    <AlertDialog open={open} onOpenChange={(next) => !next && onOpenChange(false)}>
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogMedia>
            <HugeiconsIcon icon={Undo02Icon} strokeWidth={1.5} />
          </AlertDialogMedia>
          <AlertDialogTitle>{question.title}</AlertDialogTitle>
          <AlertDialogDescription>{question.description}</AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel>Cancel</AlertDialogCancel>
          <AlertDialogAction
            shortcut="mod+enter"
            loading={undo.isPending}
            onClick={() =>
              undo.mutate(undefined, {
                onSuccess: () => onOpenChange(false),
                onError: (error) => {
                  onOpenChange(false);
                  toast.error("Couldn't undo this turn", { description: undoRefusal(error) });
                },
              })
            }
          >
            Undo
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}

/** How an undo went, in words, with Ask Otterflo to fix on a conflict and Try again on a failure. */
export function UndoStateLine({
  undo,
  target,
  canAct,
  className,
}: {
  undo: TurnUndo;
  target: Pick<UndoTarget, "runId" | "turn" | "mountId" | "repo">;
  /** The run's person: they may fix or try again. */
  canAct: boolean;
  className?: string;
}) {
  const fix = useFixUndo(target.runId, target.turn, target.mountId);
  const again = useUndoTurn(target.runId, target.turn, target.mountId);
  const text = undoLine(undo);
  const bad = undo.state === "conflict" || undo.state === "failed";
  const link = undo.state === "done" && undo.mode === "revert" && undo.sha ? `https://github.com/${target.repo}/commit/${undo.sha}` : null;
  return (
    <div role="status" className={cn("flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1 text-xs", bad ? "text-destructive" : "text-muted-foreground", className)}>
      {/* The icon stays on the text's first line when a long line wraps; the button may wrap under it. */}
      <span data-slot="undo-state-text" className="flex min-w-0 items-start gap-2">
        {undo.state === "pending" && undo.mode === "revert" ? (
          <Spinner variant="current" className="mt-px size-3.5 shrink-0" />
        ) : (
          <HugeiconsIcon icon={bad ? Alert02Icon : Undo02Icon} strokeWidth={1.75} aria-hidden className="mt-px size-3.5 shrink-0" />
        )}
        {link ? (
          <span>
            Undone · reverted in{" "}
            <a href={link} target="_blank" rel="noreferrer" className="font-mono text-foreground hover:underline">
              {undo.sha!.slice(0, 7)}
            </a>
          </span>
        ) : (
          <span className="min-w-0">{text}</span>
        )}
      </span>
      {undo.state === "conflict" && canAct ? (
        <Button
          size="sm"
          variant="outline"
          loading={fix.isPending}
          onClick={() =>
            fix.mutate(undefined, {
              onSuccess: (answer) => toast.success(answer.delivered === "new_run" ? "Otterflo is on it" : "Otterflo will take it up next"),
              onError: (error) => toast.error("Couldn't ask Otterflo", { description: error.message }),
            })
          }
        >
          Ask Otterflo to fix
        </Button>
      ) : null}
      {undo.state === "failed" && canAct ? (
        <Button size="sm" variant="outline" loading={again.isPending} onClick={() => again.mutate(undefined, { onError: (error) => toast.error("Couldn't undo this turn", { description: undoRefusal(error) }) })}>
          Try again
        </Button>
      ) : null}
    </div>
  );
}
