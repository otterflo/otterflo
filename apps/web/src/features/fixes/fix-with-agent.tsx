import { type ComponentProps, useEffect, useRef, useState } from "react";
import { Button } from "@otterflo/ui/components/button";
import { toast } from "@otterflo/ui/components/sonner";
import { HugeiconsIcon, InformationCircleIcon, MagicWand01Icon } from "@otterflo/ui/lib/icons";
import { cn } from "@otterflo/ui/lib/utils";
import { useActiveWorkspace } from "@/lib/api/use-workspace";
import { useRunEvents } from "@/features/tasks/run-events";
import { useFixAllowed, useStartFix } from "./api";
import { busyRunOf, fixKey, type FixState, outcomeOf, rememberedFix, rememberFix } from "./fix-state";

/*
 * Fix with agent (contracts/agent-runs.md, "Fix with agent"): beside the other ways out of a file
 * that reads as broken. Pressed, it turns into "Otterflo is fixing it…" while the built-in agent's
 * run goes; then the file shows the agent's edit for Keep or Rewind, as any agent edit, or the
 * run's one sentence shows where the button was. Hidden when the workspace turns `fix_file` Off, or
 * the person can't change the file.
 */

type ButtonProps = Pick<ComponentProps<typeof Button>, "variant" | "size">;

/** The button in each state, with nothing of its own to fetch. */
export function FixWithAgentView({
  state,
  onFix,
  variant = "outline",
  size,
  className,
}: { state: FixState; onFix: () => void; className?: string } & ButtonProps) {
  if (state.phase === "fixed") return null;
  if (state.phase === "unfixed") {
    return (
      <p role="status" className={cn("flex min-h-7 items-center gap-1.5 text-xs text-muted-foreground", className)}>
        <HugeiconsIcon icon={InformationCircleIcon} strokeWidth={2} aria-hidden className="size-3.5 shrink-0" />
        <span className="min-w-0">{state.sentence}</span>
      </p>
    );
  }
  const fixing = state.phase === "fixing";
  return (
    <Button variant={variant} size={size} className={className} loading={fixing} onClick={onFix}>
      <HugeiconsIcon icon={MagicWand01Icon} strokeWidth={2} data-icon="inline-start" className="size-3.5" />
      {fixing ? "Otterflo is fixing it…" : "Fix with agent"}
    </Button>
  );
}

/**
 * Starts a fix of the file at `path` and follows its run. `problem` (what's wrong, as shown) keeps
 * one fix's outcome apart from the next problem's; `onFixed` refreshes what the caller shows.
 */
export function useFixWithAgent(
  path: string,
  problem?: string | null,
  options: { onFixed?: () => void; beforeStart?: () => Promise<boolean> } = {},
) {
  const { workspace } = useActiveWorkspace();
  const key = fixKey(workspace.id, path);
  const [state, setState] = useState<FixState>(() => rememberedFix(key, problem));
  const start = useStartFix(workspace.id);
  const latest = useRef({ problem, options });
  useEffect(() => {
    latest.current = { problem, options };
  });
  useEffect(() => setState(rememberedFix(key, problem)), [key, problem]);

  const update = (next: FixState) => {
    rememberFix(key, latest.current.problem, next);
    setState(next);
  };

  const runId = state.phase === "fixing" ? state.runId : null;
  const view = useRunEvents(runId);
  useEffect(() => {
    if (!runId || !view.ended) return;
    const next = outcomeOf(runId, view);
    rememberFix(key, latest.current.problem, next);
    setState(next);
    if (next.phase === "fixed") latest.current.options.onFixed?.();
  }, [key, runId, view]);

  async function fix() {
    if (state.phase === "fixing") return;
    // The file's own view saves (or drops) what's waiting first; false stops.
    const before = latest.current.options.beforeStart;
    if (before && !(await before())) return;
    update({ phase: "fixing", runId: null });
    try {
      const started = await start.mutateAsync(path);
      update({ phase: "fixing", runId: started.runId });
    } catch (error) {
      // One fix at a time per file: follow the one already going.
      const busy = busyRunOf(error);
      if (busy) {
        update({ phase: "fixing", runId: busy });
        return;
      }
      update({ phase: "idle" });
      toast.error("Couldn't start the fix", { description: error instanceof Error ? error.message : undefined });
    }
  }

  return { state, fix };
}

export function FixWithAgent({
  path,
  problem,
  canWrite = true,
  onFixed,
  beforeStart,
  variant,
  size,
  className,
}: {
  /** The file that reads as broken. */
  path: string;
  /** What's wrong, as shown beside the button. */
  problem?: string | null;
  /** False when the person can only read the file: the button is hidden. */
  canWrite?: boolean;
  /** After the run changed the file. */
  onFixed?: () => void;
  /** Before the run starts, as before Fix it: the file view saves what's waiting. False stops. */
  beforeStart?: () => Promise<boolean>;
  className?: string;
} & ButtonProps) {
  const { workspace } = useActiveWorkspace();
  const allowed = useFixAllowed(workspace.id);
  const { state, fix } = useFixWithAgent(path, problem, { onFixed, beforeStart });
  if (!canWrite || (allowed !== true && state.phase === "idle")) return null;
  return <FixWithAgentView state={state} onFix={() => void fix()} variant={variant} size={size} className={className} />;
}
