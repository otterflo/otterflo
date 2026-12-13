import { useQuery } from "@tanstack/react-query";
import { useMemo, useState } from "react";
import { Command, CommandEmpty, CommandInput, CommandItem, CommandList } from "@otterflo/ui/components/command";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@otterflo/ui/components/dropdown-menu";
import { Popover, PopoverContent, PopoverTrigger } from "@otterflo/ui/components/popover";
import { Skeleton } from "@otterflo/ui/components/skeleton";
import { Add01Icon, HugeiconsIcon, MoreHorizontalIcon } from "@otterflo/ui/lib/icons";
import { cn } from "@otterflo/ui/lib/utils";
import { useActiveWorkspace } from "@/lib/api/use-workspace";
import { useTreeState, useWorkspaceStorage } from "@/lib/storage/workspace-storage";
import { getNode } from "@/lib/tree/tree-state";
import { useOpenItem } from "@/shell/use-open-item";
import { DesignIcon } from "@/features/files/file-icon";
import { DesignCover } from "@/features/files/home/home-previews";
import { filterDesigns, listDesigns } from "@/features/design/designs/list";
import { DesignNodeIcon } from "@/features/design/kinds/kind-icon";
import { designChoices, designsNote, newDesignName } from "./design-link-words";
import { taskDesignsQuery, useCreateLinkedDesign, useLinkDesign, useUnlinkDesign, type LinkedDesign } from "./design-links";
import type { Task } from "./types";

/*
 * A task's designs (board 3RXY-0, "The task points at its designs"): a card per linked design,
 * its first artboard as the cover and its name under it, then "New design", which makes one at the
 * top of the task's project folder (or its team folder) already linked, and "or link one". Designs
 * never live inside a task: they stay where they are on disk, and the task points at them
 * (contracts/icons-and-design-links.md, "Task design links").
 */

/** The card's cover: 150 × 104, as on the board. */
const CARD = "h-[104px] w-[150px] shrink-0 overflow-hidden rounded-lg";

export function TaskDesigns({
  task,
  folderPath,
  canEdit,
}: {
  task: Task;
  /** The task's folder (its project's, or its team's): its designs come first in the picker. */
  folderPath: string | null;
  canEdit: boolean;
}) {
  const { workspace } = useActiveWorkspace();
  const taskId = task.id!;
  const designs = useQuery(taskDesignsQuery(workspace.id, taskId));
  const create = useCreateLinkedDesign(workspace.id);
  const opener = useOpenItem();
  const linked = designs.data ?? [];
  if (!canEdit && linked.length === 0) return null;

  const makeDesign = () =>
    create.mutate(
      { taskId, name: newDesignName(task.title) },
      { onSuccess: ({ design }) => opener.open({ kind: "design", design: { id: design.nodeId, name: design.name } }) },
    );

  return (
    <section aria-label="Designs" className="flex flex-col gap-3 border-t border-border pt-5">
      <div className="flex items-baseline gap-2">
        <h2 className="text-[13px] font-semibold text-foreground">Designs</h2>
        {designsNote(linked.length) ? <span className="text-xs text-muted-foreground">{designsNote(linked.length)}</span> : null}
      </div>
      <div className="flex flex-wrap gap-3">
        {designs.isPending ? <Skeleton className={CARD} /> : null}
        {linked.map((design) => (
          <DesignCard key={design.nodeId} design={design} taskId={taskId} canEdit={canEdit} onOpen={() => opener.openNode(design.nodeId, { name: design.name })} />
        ))}
        {canEdit ? (
          <div className="flex flex-col gap-1.5">
            <button
              type="button"
              disabled={create.isPending}
              onClick={makeDesign}
              className={cn(
                CARD,
                "flex flex-col items-center justify-center gap-1.5 border border-dashed border-border text-xs font-medium text-primary outline-none transition-colors hover:bg-accent focus-visible:bg-accent disabled:opacity-60",
              )}
            >
              <HugeiconsIcon icon={Add01Icon} strokeWidth={1.75} aria-hidden className="size-4" />
              {create.isPending ? "Making it…" : "New design"}
            </button>
            <LinkDesignPicker taskId={taskId} folderPath={folderPath} linked={linked} />
          </div>
        ) : null}
      </div>
    </section>
  );
}

function DesignCard({ design, taskId, canEdit, onOpen }: { design: LinkedDesign; taskId: string; canEdit: boolean; onOpen: () => void }) {
  const { workspace } = useActiveWorkspace();
  const session = useWorkspaceStorage();
  const state = useTreeState();
  const unlink = useUnlinkDesign(workspace.id);
  // The tree has the design once it has synced; until then, and for one it can't show, its icon (by its kind) stands in.
  const inTree = Boolean(getNode(state, design.nodeId));
  const icon = (
    <span className="m-auto flex size-9 items-center justify-center rounded-lg border border-border bg-background">
      <DesignNodeIcon nodeId={design.nodeId} className="size-[18px]" />
    </span>
  );
  return (
    <div className="group/design relative flex w-[150px] flex-col gap-1.5">
      <button
        type="button"
        onClick={onOpen}
        aria-label={`Open ${design.name}`}
        className={cn(CARD, "flex border border-border bg-muted outline-none transition-colors hover:border-border-focus focus-visible:border-primary")}
      >
        {session && inTree ? (
          <DesignCover storage={session.storage} workspaceId={workspace.id} state={state} folderId={design.nodeId} fallback={icon} />
        ) : (
          icon
        )}
      </button>
      <div className="flex min-w-0 items-center gap-1">
        <button type="button" onClick={onOpen} className="min-w-0 flex-1 truncate text-left text-[13px] text-foreground outline-none hover:underline">
          {design.name}
        </button>
        {canEdit ? (
          <DropdownMenu>
            <DropdownMenuTrigger
              aria-label={`More for ${design.name}`}
              className="flex size-5 shrink-0 items-center justify-center rounded-sm text-muted-foreground opacity-0 outline-none group-hover/design:opacity-100 hover:bg-accent hover:text-foreground focus-visible:opacity-100 data-popup-open:opacity-100"
            >
              <HugeiconsIcon icon={MoreHorizontalIcon} strokeWidth={1.75} className="size-3.5" />
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end" className="w-40">
              <DropdownMenuItem onClick={() => unlink.mutate({ taskId, designNodeId: design.nodeId })}>Unlink</DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
        ) : null}
      </div>
    </div>
  );
}

/** "or link one": the designs the person can see, the task's own folder's first, minus the linked ones. */
function LinkDesignPicker({ taskId, folderPath, linked }: { taskId: string; folderPath: string | null; linked: readonly LinkedDesign[] }) {
  const { workspace } = useActiveWorkspace();
  const state = useTreeState();
  const link = useLinkDesign(workspace.id);
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const linkedIds = useMemo(() => new Set(linked.map((design) => design.nodeId)), [linked]);
  const choices = useMemo(
    () => (open ? designChoices(filterDesigns(listDesigns(state), query), folderPath, linkedIds).slice(0, 50) : []),
    [open, state, query, folderPath, linkedIds],
  );
  return (
    <Popover
      open={open}
      onOpenChange={(next) => {
        setOpen(next);
        if (!next) setQuery("");
      }}
    >
      <PopoverTrigger className="w-fit text-xs text-muted-foreground outline-none hover:text-foreground focus-visible:text-foreground">or link one</PopoverTrigger>
      <PopoverContent align="start" className="w-80 gap-0 overflow-hidden p-0">
        <Command resetKey={query} className="flex max-h-80 flex-col">
          <CommandInput value={query} onChange={(event) => setQuery(event.target.value)} placeholder="Link a design…" aria-label="Find a design" autoFocus />
          <CommandList>
            {choices.length === 0 ? <CommandEmpty>{query.trim() ? `No design matches “${query.trim()}”` : "No other designs yet"}</CommandEmpty> : null}
            {choices.map((design) => (
              <CommandItem
                key={design.node.id}
                value={design.node.id}
                icon={<DesignIcon className="size-4" />}
                meta={<span className="max-w-32 truncate">{design.folderPath.split("/").filter(Boolean).at(-1) ?? ""}</span>}
                onSelect={() => {
                  setOpen(false);
                  setQuery("");
                  link.mutate({ taskId, design: design.node.id });
                }}
              >
                <span className="truncate">{design.stem}</span>
              </CommandItem>
            ))}
          </CommandList>
        </Command>
      </PopoverContent>
    </Popover>
  );
}
