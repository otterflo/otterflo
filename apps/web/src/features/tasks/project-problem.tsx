import { useQueryClient } from "@tanstack/react-query";
import { Button } from "@otterflo/ui/components/button";
import { Alert02Icon, File02Icon, HugeiconsIcon } from "@otterflo/ui/lib/icons";
import { cn } from "@otterflo/ui/lib/utils";
import { useActiveWorkspace } from "@/lib/api/use-workspace";
import { useCanWrite } from "@/features/files/use-teams";
import { FixWithAgent } from "@/features/fixes/fix-with-agent";
import { taskKeys } from "./queries";
import type { Project } from "./types";

/*
 * A project.md that doesn't read cleanly says so on its project, in plain words, as a task file's
 * banner does (W73a), with Fix with agent first (there is no instant fix for project.md) and Open
 * the file (contracts/agent-runs.md, "Fix with agent").
 */
export function ProjectProblemBanner({
  project,
  rootId,
  onOpenFile,
  className,
}: {
  project: Pick<Project, "path" | "error">;
  /** The share root of project.md, when the tree has it: the button shows to people who can change it. */
  rootId?: string | null;
  onOpenFile?: () => void;
  className?: string;
}) {
  const { workspace } = useActiveWorkspace();
  const queryClient = useQueryClient();
  const canWrite = useCanWrite();
  if (!project.error) return null;
  return (
    <div role="alert" className={cn("flex w-full max-w-[600px] flex-col gap-2.5 rounded-lg border border-destructive/25 bg-destructive/6 px-3.5 py-3", className)}>
      <div className="flex items-start gap-2.5">
        <HugeiconsIcon icon={Alert02Icon} strokeWidth={2} aria-hidden className="mt-px size-4 shrink-0 text-destructive" />
        <p className="min-w-0 flex-1 text-sm leading-5 font-semibold text-foreground">{project.error}</p>
      </div>
      <div className="flex flex-wrap items-center gap-1.5 pl-6.5">
        <FixWithAgent
          path={`${project.path}/project.md`}
          problem={project.error}
          canWrite={rootId ? canWrite(rootId) : true}
          onFixed={() => void queryClient.invalidateQueries({ queryKey: taskKeys.projects(workspace.id) })}
        />
        {onOpenFile ? (
          <Button variant="ghost" onClick={onOpenFile}>
            <HugeiconsIcon icon={File02Icon} strokeWidth={1.75} data-icon="inline-start" className="size-3.5" />
            Open the file
          </Button>
        ) : null}
      </div>
    </div>
  );
}
