import { useQuery } from "@tanstack/react-query";
import { useMemo, useState } from "react";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from "@otterflo/ui/components/dropdown-menu";
import { toast } from "@otterflo/ui/components/sonner";
import {
  ArrowUpRight01Icon,
  BubbleChatIcon,
  CheckListIcon,
  Clock01Icon,
  Delete02Icon,
  File02Icon,
  HugeiconsIcon,
  LockIcon,
  MoreHorizontalIcon,
  PencilEdit01Icon,
  Share08Icon,
  Task01Icon,
  type IconSvgElement,
} from "@otterflo/ui/lib/icons";
import { useActiveWorkspace } from "@/lib/api/use-workspace";
import { useOpenItem } from "@/shell/use-open-item";
import { memoryClient, memoryPartsQuery, useMemorySettle } from "./api";
import { MemoryDialog, type MemoryDialogState } from "./memory-dialog";
import { sourceItem } from "./memory-row";
import { pastRange, placeLabel, readMetadata, sinceLabel, sourceChip, type SourceIcon } from "./model";
import { useMemoryPageActions } from "./page-actions";
import type { Memory } from "./types";

/*
 * A memory's metadata in Files' page editor (contracts/memory.md, "In the editor"; Paper
 * "Memory · MEMORY.md in the editor", 3X9H-0): the comment at the end of a fact's line stays in
 * the file, and the page shows a quiet chip in its place, where it came from and since when. On
 * the line's hover, a ··· with what the Guide's row offers: It changed (move to Past), Forget,
 * Share for one's own, and Open source.
 */

const ICONS: Record<SourceIcon, IconSvgElement> = {
  chat: BubbleChatIcon,
  task: Task01Icon,
  file: File02Icon,
  run: CheckListIcon,
  person: PencilEdit01Icon,
  hidden: LockIcon,
};

/** The memory with this id, from the Guide's list (already loaded there, or read once here). */
function useMemoryById(memoryId: string | undefined): Memory | null {
  const { workspace } = useActiveWorkspace();
  const parts = useQuery({ ...memoryPartsQuery(workspace.id), enabled: Boolean(memoryId), retry: false });
  return useMemo(() => {
    if (!memoryId) return null;
    for (const part of parts.data?.parts ?? []) {
      const found = part.facts.find((fact) => fact.id === memoryId) ?? part.past.find((fact) => fact.id === memoryId);
      if (found) return found;
    }
    return null;
  }, [parts.data, memoryId]);
}

/** The chip for one metadata comment: the source and the dates, from the memory when known, else from the comment; and its ··· on the line's hover. */
export function MemoryCommentChip({ raw, editable = false, saveNow }: { raw: string; editable?: boolean; saveNow?: () => void }) {
  const meta = readMetadata(raw);
  const memory = useMemoryById(meta.id);
  const since = memory?.since ?? meta.since;
  const until = memory?.until ?? meta.until ?? null;
  const chip = memory ? sourceChip(memory.source, memory) : null;
  const dates = since ? (until ? pastRange({ since, until }) : sinceLabel(since)) : null;
  const label = [chip?.label, dates].filter(Boolean).join(" · ");
  return (
    <>
      {label ? <MemoryChipView icon={chip?.icon ?? null} label={label} /> : null}
      {memory && editable ? <FactMenu memory={memory} saveNow={saveNow} /> : null}
    </>
  );
}

/** The chip itself: an icon for the source's kind, and its words. */
export function MemoryChipView({ icon, label }: { icon: SourceIcon | null; label: string }) {
  return (
    <span
      contentEditable={false}
      data-memory-chip=""
      className="mx-1 inline-flex h-5 max-w-[260px] translate-y-[-1px] items-center gap-1 rounded-sm bg-muted px-1.5 align-middle text-[11.5px] leading-4 whitespace-nowrap text-muted-foreground select-none"
    >
      {icon ? <HugeiconsIcon icon={ICONS[icon]} strokeWidth={1.75} aria-hidden className="size-3 shrink-0" /> : null}
      <span className="truncate">{label}</span>
    </span>
  );
}

/** The fact's ···, shown while the line is hovered: what the Guide's row offers, for this line. */
function FactMenu({ memory, saveNow }: { memory: Memory; saveNow?: () => void }) {
  const { workspace } = useActiveWorkspace();
  const opener = useOpenItem();
  const settle = useMemorySettle(workspace.id);
  const page = useMemoryPageActions(workspace.id);
  const [dialog, setDialog] = useState<MemoryDialogState>(null);
  const source = sourceItem(memory);
  const flush = () => saveNow?.();
  const shareTo = memory.scope === "personal" && memory.shareTo && !memory.hidden ? memory.shareTo : null;
  const shareName = shareTo ? (shareTo.scope === "workspace" ? workspace.name : placeLabel({ scope: shareTo.scope, team: shareTo.team ?? null, project: shareTo.project ?? null })) : null;
  const past = memory.section === "past";

  const share = async () => {
    flush();
    try {
      const result = await memoryClient().share(workspace.id, memory.id);
      settle();
      toast.success(result.status === "added" ? `Shared with ${shareName}` : `Suggested for ${shareName}`, {
        description: result.status === "added" ? "Agents working there use it from their next start." : "Someone who can edit it there adds it or not.",
      });
    } catch (error) {
      toast.error("Couldn't share it", { description: error instanceof Error ? error.message : undefined });
    }
  };

  return (
    // No width of its own: the ··· hangs after the chip, so a line that only just fits never wraps
    // it (hidden) onto a blank line of its own.
    <span contentEditable={false} className="inline-flex h-5 w-0 items-center overflow-visible align-middle select-none">
      <DropdownMenu>
        <DropdownMenuTrigger
          render={
            <button
              type="button"
              data-memory-more=""
              aria-label={`More for “${memory.text}”`}
              className="inline-flex size-5 shrink-0 translate-y-[-1px] items-center justify-center rounded-sm text-muted-foreground opacity-0 transition-opacity outline-none hover:bg-muted hover:text-foreground focus-visible:opacity-100 data-[popup-open]:opacity-100"
            />
          }
        >
          <HugeiconsIcon icon={MoreHorizontalIcon} strokeWidth={1.75} className="size-3.5" />
        </DropdownMenuTrigger>
        <DropdownMenuContent align="start" className="w-60">
          {!past && memory.canEdit ? (
            <DropdownMenuItem onClick={() => setDialog({ kind: "edit", memory, changed: true })}>
              <HugeiconsIcon icon={Clock01Icon} strokeWidth={1.5} />
              It changed (move to Past)
            </DropdownMenuItem>
          ) : null}
          {shareTo ? (
            <DropdownMenuItem onClick={() => void share()}>
              <HugeiconsIcon icon={Share08Icon} strokeWidth={1.5} />
              Share with {shareName}
            </DropdownMenuItem>
          ) : null}
          {source ? (
            <DropdownMenuItem onClick={() => opener.open(source)}>
              <HugeiconsIcon icon={ArrowUpRight01Icon} strokeWidth={1.5} />
              Open source
            </DropdownMenuItem>
          ) : null}
          {memory.canEdit || memory.canUndo ? (
            <>
              <DropdownMenuSeparator />
              <DropdownMenuItem variant="destructive" onClick={() => void page.forget([{ id: memory.id, text: memory.text }], flush)}>
                <HugeiconsIcon icon={Delete02Icon} strokeWidth={1.5} />
                Forget
              </DropdownMenuItem>
            </>
          ) : null}
        </DropdownMenuContent>
      </DropdownMenu>
      <MemoryDialog workspaceId={workspace.id} state={dialog} onClose={() => setDialog(null)} />
    </span>
  );
}
