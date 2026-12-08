import { useQuery } from "@tanstack/react-query";
import { useMemo, useState } from "react";
import { Command, CommandEmpty, CommandInput, CommandItem, CommandList } from "@otterflo/ui/components/command";
import { Popover, PopoverContent, PopoverTrigger } from "@otterflo/ui/components/popover";
import { TaskStatusIcon } from "@otterflo/ui/components/task-icons";
import { Add01Icon, Cancel01Icon, HugeiconsIcon } from "@otterflo/ui/lib/icons";
import { cn } from "@otterflo/ui/lib/utils";
import { useActiveWorkspace } from "@/lib/api/use-workspace";
import { useTreeState } from "@/lib/storage/workspace-storage";
import { pathOf, type TreeNode } from "@/lib/tree/tree-state";
import { useOpenItem } from "@/shell/use-open-item";
import { taskChoices } from "@/features/tasks/design-link-words";
import { designTasksQuery, useLinkDesign, useUnlinkDesign, type LinkedTask } from "@/features/tasks/design-links";
import { tasksQuery } from "@/features/tasks/queries";
import { FileIcon } from "@/features/files/file-icon";

/*
 * Which tasks a design is for (board 3RXY-0, "The design points back"): under the design's place,
 * "For" and a chip per linked task (click opens it, × unlinks), then "+ Link a task". Links follow
 * the design and its tasks through renames and moves (contracts/icons-and-design-links.md).
 */
export function DesignTaskLinks({ node, readOnly }: { node: TreeNode; readOnly: boolean }) {
  const { workspace } = useActiveWorkspace();
  const tasks = useQuery(designTasksQuery(workspace.id, node.id));
  const linked = tasks.data ?? [];
  if (readOnly && linked.length === 0) return null;
  return (
    <div className="flex min-h-8 shrink-0 flex-wrap items-center gap-1.5 border-b border-border px-4 py-1">
      <span className="text-xs text-muted-foreground">For</span>
      {linked.map((task) => (
        <TaskChip key={task.id} task={task} designNodeId={node.id} canUnlink={!readOnly} />
      ))}
      {!readOnly ? <LinkTaskPicker node={node} linked={linked} /> : null}
    </div>
  );
}

function TaskChip({ task, designNodeId, canUnlink }: { task: LinkedTask; designNodeId: string; canUnlink: boolean }) {
  const { workspace } = useActiveWorkspace();
  const opener = useOpenItem();
  const unlink = useUnlinkDesign(workspace.id);
  return (
    <span className="group/chip flex h-6 max-w-72 items-center rounded-full bg-tint text-xs text-tint-foreground">
      <button
        type="button"
        onClick={() => opener.open({ kind: "task", id: task.id, title: task.title })}
        title={`Open ${task.id}`}
        className={cn("flex min-w-0 items-center gap-1.5 rounded-full py-0.5 pl-2 outline-none hover:underline", canUnlink ? "pr-1" : "pr-2.5")}
      >
        {task.status ? <TaskStatusIcon status={task.status} className="size-3 shrink-0" /> : <FileIcon name="task.md" className="size-3 shrink-0" />}
        <span className="shrink-0 font-medium">{task.id}</span>
        <span className="truncate">{task.title}</span>
      </button>
      {canUnlink ? (
        <button
          type="button"
          aria-label={`Unlink ${task.id}`}
          disabled={unlink.isPending}
          onClick={() => unlink.mutate({ taskId: task.id, designNodeId })}
          className="mr-1 flex size-4 shrink-0 items-center justify-center rounded-full opacity-0 outline-none group-hover/chip:opacity-100 hover:bg-primary/15 focus-visible:opacity-100"
        >
          <HugeiconsIcon icon={Cancel01Icon} strokeWidth={2} aria-hidden className="size-2.5" />
        </button>
      ) : null}
    </span>
  );
}

/** "+ Link a task": the tasks the person can see, the design's project's first, then its team's. */
function LinkTaskPicker({ node, linked }: { node: TreeNode; linked: readonly LinkedTask[] }) {
  const { workspace } = useActiveWorkspace();
  const state = useTreeState();
  const link = useLinkDesign(workspace.id);
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const all = useQuery({ ...tasksQuery(workspace.id, {}), enabled: open });
  const designPath = pathOf(state, node.id) ?? node.path;
  const linkedIds = useMemo(() => new Set(linked.map((task) => task.id)), [linked]);
  const choices = useMemo(() => {
    const needle = query.trim().toLowerCase();
    const matching = (all.data ?? []).filter(
      (task) => !needle || (task.id ?? "").toLowerCase().includes(needle) || task.title.toLowerCase().includes(needle),
    );
    return taskChoices(matching, designPath, linkedIds).slice(0, 50);
  }, [all.data, query, designPath, linkedIds]);
  return (
    <Popover
      open={open}
      onOpenChange={(next) => {
        setOpen(next);
        if (!next) setQuery("");
      }}
    >
      <PopoverTrigger className="flex h-6 items-center gap-1 rounded-sm px-1.5 text-xs text-muted-foreground outline-none hover:bg-accent hover:text-foreground focus-visible:text-foreground">
        <HugeiconsIcon icon={Add01Icon} strokeWidth={2} aria-hidden className="size-3" />
        Link a task
      </PopoverTrigger>
      <PopoverContent align="start" className="w-96 gap-0 overflow-hidden p-0">
        <Command resetKey={query} className="flex max-h-80 flex-col">
          <CommandInput value={query} onChange={(event) => setQuery(event.target.value)} placeholder="Link a task…" aria-label="Find a task" autoFocus />
          <CommandList>
            {all.isPending ? <CommandEmpty>Loading tasks…</CommandEmpty> : null}
            {!all.isPending && choices.length === 0 ? (
              <CommandEmpty>{query.trim() ? `No task matches “${query.trim()}”` : "No other tasks to link"}</CommandEmpty>
            ) : null}
            {choices.map((task) => (
              <CommandItem
                key={task.id!}
                value={task.id!}
                icon={task.status ? <TaskStatusIcon status={task.status} className="size-3.5" /> : <FileIcon name="task.md" className="size-3.5" />}
                meta={task.id}
                onSelect={() => {
                  setOpen(false);
                  setQuery("");
                  link.mutate({ taskId: task.id!, design: node.id });
                }}
              >
                <span className="truncate">{task.title}</span>
              </CommandItem>
            ))}
          </CommandList>
        </Command>
      </PopoverContent>
    </Popover>
  );
}
