import { useQuery } from "@tanstack/react-query";
import { useEffect, useMemo, useState } from "react";
import { Command, CommandDialog, CommandEmpty, CommandInput, CommandItem, CommandList } from "@otterflo/ui/components/command";
import {
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuShortcut,
  DropdownMenuSub,
  DropdownMenuSubContent,
  DropdownMenuSubTrigger,
} from "@otterflo/ui/components/dropdown-menu";
import { toast } from "@otterflo/ui/components/sonner";
import { TaskStatusIcon } from "@otterflo/ui/components/task-icons";
import { Add01Icon, Cancel01Icon, CheckListIcon, HugeiconsIcon } from "@otterflo/ui/lib/icons";
import { useActiveWorkspace } from "@/lib/api/use-workspace";
import { useTreeState } from "@/lib/storage/workspace-storage";
import { pathOf, type TreeNode } from "@/lib/tree/tree-state";
import { useOpenItem } from "@/shell/use-open-item";
import { taskChoices } from "@/features/tasks/design-link-words";
import { designTasksQuery, useLinkDesign, useUnlinkDesign } from "@/features/tasks/design-links";
import { tasksQuery } from "@/features/tasks/queries";
import type { TaskStatus } from "@/features/tasks/types";
import { FileIcon } from "@/features/files/file-icon";

/*
 * Which tasks a design is for, in its ···: a click on one opens it, its × takes the link away, and
 * "Link a task…" adds one. The links follow the design and its tasks through renames and moves.
 */

const TaskMark = ({ status }: { status: TaskStatus | null | undefined }) =>
  status ? <TaskStatusIcon status={status} className="size-4" /> : <FileIcon name="task.md" className="size-4" />;

/** Somebody who can't change the design sees it only while there are some. */
export function DesignTasksMenu({ designId, canEdit, onLink }: { designId: string; canEdit: boolean; onLink: () => void }) {
  const { workspace } = useActiveWorkspace();
  const linked = useQuery(designTasksQuery(workspace.id, designId)).data ?? [];
  const unlink = useUnlinkDesign(workspace.id);
  const opener = useOpenItem();
  if (!canEdit && linked.length === 0) return null;
  return (
    <DropdownMenuSub>
      <DropdownMenuSubTrigger>
        <HugeiconsIcon icon={CheckListIcon} strokeWidth={1.5} />
        <span className="flex-1">Tasks</span>
        {linked.length > 0 ? <DropdownMenuShortcut className="ml-0">{linked.length}</DropdownMenuShortcut> : null}
      </DropdownMenuSubTrigger>
      <DropdownMenuSubContent className="w-72">
        {linked.map((task) => (
          <div key={task.id} className="flex">
            <DropdownMenuItem className="min-w-0 flex-1" onClick={() => opener.open({ kind: "task", id: task.id, title: task.title })}>
              <TaskMark status={task.status} />
              <span className="min-w-0 flex-1 truncate">{task.title}</span>
              <DropdownMenuShortcut className="ml-0">{task.id}</DropdownMenuShortcut>
            </DropdownMenuItem>
            {canEdit ? (
              <DropdownMenuItem
                aria-label={`Unlink ${task.id}`}
                className="w-[30px] shrink-0 justify-center px-0"
                closeOnClick={false}
                disabled={unlink.isPending}
                onClick={(event) => {
                  // Its row goes: the keyboard stays in the menu.
                  event.currentTarget.closest<HTMLElement>("[role=menu]")?.focus();
                  unlink.mutate({ taskId: task.id, designNodeId: designId });
                }}
              >
                <HugeiconsIcon icon={Cancel01Icon} strokeWidth={1.75} className="size-3.5" />
              </DropdownMenuItem>
            ) : null}
          </div>
        ))}
        {canEdit && linked.length > 0 ? <DropdownMenuSeparator /> : null}
        {canEdit ? (
          <DropdownMenuItem onClick={onLink}>
            <HugeiconsIcon icon={Add01Icon} strokeWidth={1.5} />
            Link a task…
          </DropdownMenuItem>
        ) : null}
      </DropdownMenuSubContent>
    </DropdownMenuSub>
  );
}

/** The tasks the person can see that aren't linked yet: the design's project's first, then its team's. */
export function LinkTaskDialog({ design, open, onClose }: { design: TreeNode; open: boolean; onClose: () => void }) {
  const { workspace } = useActiveWorkspace();
  const state = useTreeState();
  const link = useLinkDesign(workspace.id);
  const [query, setQuery] = useState("");
  useEffect(() => {
    if (open) setQuery("");
  }, [open]);
  const all = useQuery({ ...tasksQuery(workspace.id, {}), enabled: open });
  const linked = useQuery({ ...designTasksQuery(workspace.id, design.id), enabled: open });
  const path = pathOf(state, design.id) ?? design.path;
  const choices = useMemo(() => {
    const words = query.trim().toLowerCase();
    const matching = (all.data ?? []).filter((task) => !words || (task.id ?? "").toLowerCase().includes(words) || task.title.toLowerCase().includes(words));
    return taskChoices(matching, path, new Set((linked.data ?? []).map((task) => task.id))).slice(0, 50);
  }, [all.data, linked.data, query, path]);
  return (
    <CommandDialog open={open} onOpenChange={(next) => !next && onClose()} title="Link a task to this design">
      <Command resetKey={query}>
        <CommandInput autoFocus aria-label="Task" placeholder="Which task is this design for?" value={query} onChange={(event) => setQuery(event.target.value)} />
        <CommandList className="max-h-80">
          {all.isPending ? <CommandEmpty>Loading tasks…</CommandEmpty> : null}
          {all.isError ? <CommandEmpty>Couldn't load the tasks</CommandEmpty> : null}
          {all.isSuccess && choices.length === 0 ? <CommandEmpty>{query.trim() ? `No task matches “${query.trim()}”` : "No other tasks to link"}</CommandEmpty> : null}
          {choices.map((task) => (
            <CommandItem
              key={task.id!}
              value={task.id!}
              icon={<TaskMark status={task.status} />}
              meta={task.id}
              onSelect={() => {
                onClose();
                link.mutate({ taskId: task.id!, design: design.id }, { onSuccess: () => toast.success(`Linked to ${task.id}`) });
              }}
            >
              <span className="truncate">{task.title}</span>
            </CommandItem>
          ))}
        </CommandList>
      </Command>
    </CommandDialog>
  );
}
