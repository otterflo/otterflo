import { useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { Button } from "@otterflo/ui/components/button";
import { toast } from "@otterflo/ui/components/sonner";
import { HugeiconsIcon, Tick02Icon } from "@otterflo/ui/lib/icons";
import { cn } from "@otterflo/ui/lib/utils";
import { instructionKeys, instructionsApi } from "@/features/instructions/api";
import { useFileActions } from "@/features/files/use-file-actions";
import { useActiveWorkspace } from "@/lib/api/use-workspace";
import { undoDone, type DoneAction, type UndoDeps } from "./done-actions";

type UndoState = "idle" | "undoing" | "undone";

/**
 * One thing an agent did on its own that can be undone (`action.done`): "Restored pricing.md to
 * version 12 · Undo". Undo is for the person the run works for, as its cards are; once it worked
 * the line says "Undone". A failed Undo says why in a toast.
 */
export function DoneLine({ action, canUndo, className }: { action: DoneAction; canUndo: boolean; className?: string }) {
  const { workspace } = useActiveWorkspace();
  const files = useFileActions();
  const queryClient = useQueryClient();
  const [state, setState] = useState<UndoState>("idle");
  const deps: UndoDeps = {
    restore: (nodeId, version) => files.restore(nodeId, version),
    remove: (nodeId) => files.remove(nodeId),
    restoreInstructions: async (version) => {
      await instructionsApi.restore(workspace.id, "workspace", version);
      void queryClient.invalidateQueries({ queryKey: instructionKeys.all(workspace.id) });
    },
  };

  const undo = () => {
    if (!action.undo || state !== "idle") return;
    setState("undoing");
    undoDone(action.undo, deps)
      .then((done) => setState(done ? "undone" : "idle"))
      .catch((error: unknown) => {
        setState("idle");
        toast.error("Couldn't undo it", { description: error instanceof Error ? error.message : undefined });
      });
  };

  return (
    <span className={cn("flex min-h-6 min-w-0 items-center gap-2 text-xs text-muted-foreground", className)}>
      <HugeiconsIcon icon={Tick02Icon} strokeWidth={2} aria-hidden className="size-3.5 shrink-0" />
      <span className="min-w-0 truncate" title={action.path ?? undefined}>
        {action.text}
      </span>
      {state === "undone" ? (
        <span className="shrink-0">· Undone</span>
      ) : action.undo && canUndo ? (
        <>
          <span aria-hidden className="shrink-0">
            ·
          </span>
          <Button
            variant="link"
            size="sm"
            className="h-auto shrink-0 px-0 text-xs font-normal"
            disabled={state === "undoing"}
            aria-label={`Undo: ${action.text}`}
            onClick={undo}
          >
            Undo
          </Button>
        </>
      ) : null}
    </span>
  );
}
