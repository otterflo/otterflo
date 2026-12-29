import type { ReactNode } from "react";
import { Button } from "@otterflo/ui/components/button";
import { Kbd } from "@otterflo/ui/components/kbd";
import { toast } from "@otterflo/ui/components/sonner";
import { Cancel01Icon, HugeiconsIcon, PlayIcon } from "@otterflo/ui/lib/icons";
import { cn } from "@otterflo/ui/lib/utils";
import { BatchRunPicker } from "./agent-picker";
import { groupFromResult, MAX_TASK_RUNS, runGroups, startedText, type TaskRunsResult } from "./batch-runs";
import { SkippedReasons } from "./run-groups";

/*
 * What several selected tasks get (contracts/github.md, "Running several at once"): a bar with how
 * many are selected, Run (one agent, mode and place for all of them), Mark done and Clear. Run all on a
 * column selects its tasks and opens the same Run.
 */

/** The bar itself, with its Run button passed in (the picker, or a plain button in the gallery). */
export function SelectionBarView({ count, onClear, children, className }: { count: number; onClear: () => void; children: ReactNode; className?: string }) {
  return (
    <div role="toolbar" aria-label="Selected tasks" className={cn("flex h-10 items-center gap-1.5 rounded-xl border border-line-raised bg-popover pr-1.5 pl-3 shadow-popover", className)}>
      <span aria-live="polite" className="text-sm font-medium whitespace-nowrap text-foreground tabular-nums">
        {count} selected
      </span>
      {count > MAX_TASK_RUNS ? <span className="text-xs whitespace-nowrap text-muted-foreground">· Run takes the first {MAX_TASK_RUNS}</span> : null}
      <span aria-hidden className="mx-1 h-4 w-px bg-border" />
      {children}
      <Button variant="ghost" size="sm" onClick={onClear} aria-label="Clear the selection">
        <HugeiconsIcon icon={Cancel01Icon} strokeWidth={1.75} data-icon="inline-start" aria-hidden />
        Clear
        <Kbd aria-hidden size="sm">
          Esc
        </Kbd>
      </Button>
    </div>
  );
}

export function RunButton(props: React.ComponentProps<typeof Button>) {
  return (
    <Button size="sm" {...props}>
      <HugeiconsIcon icon={PlayIcon} strokeWidth={1.75} data-icon="inline-start" aria-hidden />
      Run
    </Button>
  );
}

/** The bar on a board or list: Run opens the batch picker; a start makes a group and a toast. */
export function SelectionBar({
  workspaceId,
  taskIds,
  titles,
  scopeName,
  open,
  onOpenChange,
  onMarkDone,
  onClear,
  className,
}: {
  workspaceId: string;
  taskIds: readonly string[];
  titles: ReadonlyMap<string, string>;
  /** Where the agents work: the team's or project's name. */
  scopeName: string;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** Left out when none of them can be finished: they are done, or an agent is on each. */
  onMarkDone?: () => void;
  onClear: () => void;
  className?: string;
}) {
  return (
    <SelectionBarView count={taskIds.length} onClear={onClear} className={className}>
      <BatchRunPicker
        batch={{
          taskIds,
          onStarted: (result) => {
            announceStarted(workspaceId, result, titles);
            onClear();
          },
        }}
        place={scopeName}
        open={open}
        onOpenChange={onOpenChange}
        trigger={<RunButton />}
      />
      {onMarkDone ? (
        <Button variant="outline" size="sm" onClick={onMarkDone}>
          Mark done
        </Button>
      ) : null}
    </SelectionBarView>
  );
}

/** "8 runs started · 2 skipped", with why on expand, and the group on the board. */
export function announceStarted(workspaceId: string, result: TaskRunsResult, titles: ReadonlyMap<string, string>, now = new Date()): void {
  runGroups(workspaceId).add(groupFromResult(result, titles, now.toISOString()));
  const skipped = result.skipped.map(({ taskId, reason }) => ({ key: taskId, label: taskId, title: titles.get(taskId) ?? "", reason }));
  const options = skipped.length ? { description: <SkippedReasons items={skipped} /> } : undefined;
  if (result.started.length) toast.success(startedText(result), options);
  else toast.error(startedText(result), options);
}
