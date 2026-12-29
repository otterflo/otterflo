import { useId, useState } from "react";
import { ArrowRight01Icon, HugeiconsIcon } from "@otterflo/ui/lib/icons";
import { cn } from "@otterflo/ui/lib/utils";
import { ChangeWords, useChangeWords } from "./change-words";
import { ChangedBox, ChangedFiles, useHelpersWithFiles } from "./changed-files";
import { plural } from "./format";
import type { Run, Task } from "./types";
import { canSayMore, filesOf } from "./what-changed";

/**
 * What an agent's finished work left on a task: the things it changed, and "What should change?" under
 * them. In review it stands open over the description (`shown`). Afterwards it is one line under it,
 * "3 files changed", that opens. Nothing where there is nothing of either.
 */
export function WorkDone({
  task,
  run,
  paths = run.changedFiles,
  shown = false,
  own,
  canChange,
  me,
  workspaceId,
}: {
  task: Task;
  /** The finished run. */
  run: Run;
  /** What it changed, where its events know that before the activity does. */
  paths?: readonly string[];
  shown?: boolean;
  /** The task's own file. */
  own: string;
  canChange: boolean;
  me: string;
  workspaceId: string;
}) {
  const id = useId();
  const [open, setOpen] = useState(false);
  const helpers = useHelpersWithFiles(run);
  const words = useChangeWords(workspaceId, task.id);
  const count = filesOf(paths, helpers);
  // Finished work can always be sent back. On a task that has gone on, the line comes with its files; words that weren't sent are always there.
  const asks = canSayMore({ task, run, canChange, words }) && (shown || open || task.status === "in_review" || task.status === "done" || words.trim() !== "");
  if (!count && !asks) return null;
  const files = <ChangedFiles runId={run.id} paths={paths} helpers={helpers} own={own} shows />;
  return (
    <ChangedBox>
      {!count ? null : shown ? (
        files
      ) : (
        <>
          <button
            type="button"
            aria-expanded={open}
            aria-controls={open ? id : undefined}
            onClick={() => setOpen((value) => !value)}
            className="flex min-h-[46px] w-full items-center gap-2.5 px-3.5 text-left text-sm text-muted-foreground outline-none hover:bg-accent hover:text-foreground focus-visible:bg-accent focus-visible:text-foreground"
          >
            <HugeiconsIcon icon={ArrowRight01Icon} strokeWidth={1.75} aria-hidden className={cn("size-4 shrink-0 transition-transform motion-reduce:transition-none", open && "rotate-90")} />
            {plural(count, "file", "files")} changed
          </button>
          {open ? (
            <div id={id} className="border-t border-line-subtle">
              {files}
            </div>
          ) : null}
        </>
      )}
      {asks ? (
        <div className={cn(count > 0 && "border-t border-line-subtle")}>
          <ChangeWords workspaceId={workspaceId} taskId={task.id!} run={run} running={task.running} me={me} />
        </div>
      ) : null}
    </ChangedBox>
  );
}
