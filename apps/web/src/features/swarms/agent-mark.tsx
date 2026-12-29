import { HalftoneSea } from "@otterflo/ui/components/halftone-sea";
import { RunStatusIcon } from "@otterflo/ui/components/run-row";
import { TaskStatusIcon } from "@otterflo/ui/components/task-icons";
import { WorkingDots } from "@otterflo/ui/components/working-dots";
import { GitPullRequestIcon, HugeiconsIcon, LockKeyIcon } from "@otterflo/ui/lib/icons";
import type { TaskStatus } from "@otterflo/ui/lib/tasks";
import { cn } from "@otterflo/ui/lib/utils";
import { isHiddenHelper, type HelperRow } from "./types";
import type { RowPerson } from "./words";

/** An agent that hasn't had its turn, or that waits for somebody else. */
export const StillDots = () => <HalftoneSea state="done" size="dots" />;

/**
 * How a subagent stands, before its words, in its row of the card and of the steps' tree. The dots move
 * while it works and while it waits for the reader, and lie still while it waits for anyone or anything
 * else. A finished one has its task's own icon.
 */
export function AgentMark({ row, person, task = null }: { row: HelperRow; person: RowPerson | null; task?: TaskStatus | null }) {
  // The words beside it say all of this, except that it works.
  const works = !isHiddenHelper(row) && row.state === "working";
  return (
    <span aria-hidden={works ? undefined : true} className="flex w-4 shrink-0 items-center justify-center">
      {markOf(row, person, task)}
    </span>
  );
}

function markOf(row: HelperRow, person: RowPerson | null, task: TaskStatus | null) {
  if (isHiddenHelper(row)) return <HugeiconsIcon icon={LockKeyIcon} strokeWidth={1.75} className="size-3.5 text-muted-foreground" />;
  switch (row.state) {
    case "working":
      return <WorkingDots label="Working" />;
    case "needs_person":
      return person?.isViewer ? <WorkingDots label="" /> : <StillDots />;
    case "pending":
    case "queued":
      return <StillDots />;
    case "failed":
    case "stopped":
      return <RunStatusIcon status={row.state} className="size-3.5" />;
    case "finished": {
      const pull = row.review?.pullRequest;
      if (pull?.state === "open") return <HugeiconsIcon icon={GitPullRequestIcon} strokeWidth={1.75} className={cn("size-3.5", pull.checks === "failing" ? "text-destructive" : "text-muted-foreground")} />;
      return <TaskStatusIcon status={pull?.state === "merged" ? "done" : (task ?? (row.review?.files ? "in_review" : "done"))} className="size-3.5" />;
    }
  }
}
