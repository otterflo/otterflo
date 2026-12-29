import { useQueryClient } from "@tanstack/react-query";
import { useState, type ReactNode } from "react";
import { Button } from "@otterflo/ui/components/button";
import { Kbd } from "@otterflo/ui/components/kbd";
import { toast } from "@otterflo/ui/components/sonner";
import { isEditableTarget } from "@otterflo/ui/lib/shortcuts";
import { Alert02Icon, ArrowTurnBackwardIcon, File02Icon, HugeiconsIcon, RefreshIcon, Tick02Icon } from "@otterflo/ui/lib/icons";
import { taskStatusLabels } from "@otterflo/ui/lib/tasks";
import { cn } from "@otterflo/ui/lib/utils";
import { useActiveWorkspace } from "@/lib/api/use-workspace";
import { pageStem } from "@/features/files/display-name";
import { useFileActions } from "@/features/files/use-file-actions";
import { useCanWrite } from "@/features/files/use-teams";
import { FixWithAgent } from "@/features/fixes/fix-with-agent";
import { firstName, timeAgo } from "./format";
import { refreshTaskFile, useRepairTask } from "./queries";
import { markFixed } from "./task-fixes";
import { useSyncTaskNode, useTaskNode } from "./task-files";
import type { AuthorRef, TaskSummary } from "./types";

/*
 * W73a: a task file that doesn't read cleanly says so in plain words, with three ways out:
 * "Fix it" (the API rewrites the front matter from what it can read, else the last good read),
 * "Go back to the last good version" (storage's restore), and "Open the file". After a fix the
 * banner goes, a toast offers Undo (⌘Z), and the activity says "fixed the file" (W73b). Beside
 * "Fix it", "Fix with agent" asks the built-in agent to repair the file (contracts/agent-runs.md).
 */

const UNDO_KEYS = "mod+z";
const UNDO_FOR_MS = 8000;

let disarmUndo: (() => void) | null = null;

/**
 * ⌘Z undoes the last fix or rewind for a few seconds, unless a field has focus (it has its own
 * undo). It outlives the banner, which goes as soon as the fix lands.
 */
function armUndoKey(undo: () => void): void {
  disarmUndo?.();
  const onKeyDown = (event: KeyboardEvent) => {
    if (!(event.metaKey || event.ctrlKey) || event.shiftKey || event.altKey || event.key.toLowerCase() !== "z") return;
    if (isEditableTarget(event.target)) return;
    event.preventDefault();
    disarmUndo?.();
    undo();
  };
  window.addEventListener("keydown", onKeyDown);
  const timer = setTimeout(() => disarmUndo?.(), UNDO_FOR_MS);
  disarmUndo = () => {
    window.removeEventListener("keydown", onKeyDown);
    clearTimeout(timer);
    disarmUndo = null;
  };
}

/** "Sam Taylor edited the file 10 min ago · showing what Otterflo last read". */
export function problemNote(task: Pick<TaskSummary, "updatedAt" | "unreadFields" | "lastGoodVersion">, by: AuthorRef | null | undefined, now = new Date()): string {
  const who = by ? (by.agent ? `${by.agent.name} for ${firstName(by.name)}` : by.name) : null;
  const when = timeAgo(task.updatedAt, now);
  const edited = who ? `${who} edited the file${when ? ` ${when}` : ""}` : when ? `Changed ${when}` : "";
  const shown = task.unreadFields?.length ? "showing what Otterflo last read" : task.lastGoodVersion === null ? "Otterflo hasn't read it as a task yet" : "";
  return [edited, shown].filter(Boolean).join(" · ");
}

export function TaskProblemBanner({
  task,
  updatedBy,
  onOpenFile,
  beforeChange,
  className,
}: {
  task: TaskSummary;
  /** Who changed the file last, when known (the task page has it). */
  updatedBy?: AuthorRef | null;
  /** Leave out where the file is already open. */
  onOpenFile?: () => void;
  /** Runs before a fix or going back: the task file view saves (or drops) what's waiting. False stops. */
  beforeChange?: () => Promise<boolean>;
  className?: string;
}) {
  const { workspace } = useActiveWorkspace();
  const queryClient = useQueryClient();
  const repair = useRepairTask(workspace.id);
  const actions = useFileActions();
  const syncNode = useSyncTaskNode();
  const node = useTaskNode(task);
  const canWrite = useCanWrite();
  const [goingBack, setGoingBack] = useState(false);
  const nodeId = task.nodeId ?? node?.id ?? null;
  const name = task.id ?? pageStem(task.title);

  async function undoTo(version: number) {
    if (!nodeId) return;
    if (await actions.restore(nodeId, version)) refreshTaskFile(queryClient, workspace.id, task.id);
  }

  async function fix() {
    if (!nodeId || repair.isPending) return;
    if (beforeChange && !(await beforeChange())) return;
    const before = node?.version ?? undefined;
    const fixed = await repair.mutateAsync({ nodeId, baseVersion: before }).catch(() => null);
    if (!fixed) return;
    // What came back, for the activity: "status back to In progress".
    const note =
      task.unreadFields?.includes("status") && fixed.status ? `status back to ${taskStatusLabels[fixed.status]}` : null;
    markFixed(workspace.id, fixed.id, fixed.version, note);
    void syncNode(nodeId);
    if (before === undefined) {
      toast.success(`Fixed ${fixed.id ?? name}`);
      return;
    }
    const undo = () => void undoTo(before);
    armUndoKey(undo);
    toast.success(`Fixed ${fixed.id ?? name}`, {
      action: {
        label: (
          <span className="flex items-center gap-1.5">
            Undo
            <Kbd keys={UNDO_KEYS} />
          </span>
        ),
        onClick: undo,
      },
    });
  }

  async function goBack() {
    const good = task.lastGoodVersion;
    if (!nodeId || good === null || good === undefined || goingBack) return;
    if (beforeChange && !(await beforeChange())) return;
    const before = node?.version ?? undefined;
    setGoingBack(true);
    const ok = await actions.restore(nodeId, good);
    setGoingBack(false);
    if (!ok) return;
    refreshTaskFile(queryClient, workspace.id, task.id);
    if (before === undefined) {
      toast.success(`${name} went back to the last good version`);
      return;
    }
    const undo = () => void undoTo(before);
    armUndoKey(undo);
    toast.success(`${name} went back to the last good version`, {
      action: {
        label: (
          <span className="flex items-center gap-1.5">
            Undo
            <Kbd keys={UNDO_KEYS} />
          </span>
        ),
        onClick: undo,
      },
    });
  }

  const note = problemNote(task, updatedBy);
  const fromLastRead = Boolean(task.unreadFields?.length);

  return (
    <div
      role="alert"
      className={cn("flex w-full max-w-[600px] flex-col gap-2.5 rounded-lg border border-destructive/25 bg-destructive/6 px-3.5 py-3", className)}
    >
      <div className="flex items-start gap-2.5">
        <HugeiconsIcon icon={Alert02Icon} strokeWidth={2} aria-hidden className="mt-px size-4 shrink-0 text-destructive" />
        <div className="flex min-w-0 flex-1 flex-col gap-0.5">
          <p className="text-sm leading-5 font-semibold text-foreground">{task.error}</p>
          {note ? <p className="text-xs text-muted-foreground">{note}</p> : null}
        </div>
      </div>
      <div className="flex flex-wrap items-center gap-1.5 pl-6.5">
        <Button loading={repair.isPending} disabled={!nodeId} onClick={() => void fix()}>
          Fix it
        </Button>
        <FixWithAgent
          path={task.path}
          problem={task.error}
          canWrite={node ? canWrite(node.rootId) : true}
          beforeStart={beforeChange}
          onFixed={() => refreshTaskFile(queryClient, workspace.id, task.id)}
        />
        {task.lastGoodVersion ? (
          <Button variant="outline" loading={goingBack} disabled={!nodeId} onClick={() => void goBack()}>
            <HugeiconsIcon icon={ArrowTurnBackwardIcon} strokeWidth={2} data-icon="inline-start" className="size-3.5" />
            Go back to the last good version
          </Button>
        ) : null}
        {onOpenFile ? (
          <Button variant="ghost" onClick={onOpenFile}>
            <HugeiconsIcon icon={File02Icon} strokeWidth={1.75} data-icon="inline-start" className="size-3.5" />
            Open the file
          </Button>
        ) : null}
      </div>
      <div className="flex flex-wrap items-center gap-1.5 pl-6.5">
        {fromLastRead ? (
          <ProblemChip icon={<HugeiconsIcon icon={RefreshIcon} strokeWidth={2.25} aria-hidden className="size-[11px] text-muted-foreground" />}>
            Properties from last read
          </ProblemChip>
        ) : null}
        <ProblemChip icon={<HugeiconsIcon icon={Tick02Icon} strokeWidth={2.5} aria-hidden className="size-[11px] text-success" />}>
          Description kept
        </ProblemChip>
      </div>
    </div>
  );
}

function ProblemChip({ icon, children }: { icon: ReactNode; children: ReactNode }) {
  return (
    <span className="flex h-5 items-center gap-[5px] rounded-sm border border-border bg-background pr-[7px] pl-1.5 text-2xs font-medium text-muted-foreground">
      {icon}
      {children}
    </span>
  );
}
