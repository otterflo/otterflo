import { useQuery } from "@tanstack/react-query";
import { useMemo } from "react";
import { BubbleChatIcon, CheckListIcon, File02Icon, HugeiconsIcon, LockIcon, PencilEdit01Icon, Task01Icon, type IconSvgElement } from "@otterflo/ui/lib/icons";
import { useActiveWorkspace } from "@/lib/api/use-workspace";
import { memoryPartsQuery } from "./api";
import { pastRange, readMetadata, sinceLabel, sourceChip, type SourceIcon } from "./model";
import type { Memory } from "./types";

/*
 * A memory's metadata in Files' page editor (contracts/memory.md, "In the editor"; Paper
 * "Memory · MEMORY.md in the editor", 3X9H-0): the comment at the end of a fact's line stays in
 * the file, and the page shows a quiet chip in its place, where it came from and since when. The
 * Guide shows the same memory as a row; the raw view shows the comment as written.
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

/** The chip for one metadata comment: the source and the dates, from the memory when known, else from the comment. */
export function MemoryCommentChip({ raw }: { raw: string }) {
  const meta = readMetadata(raw);
  const memory = useMemoryById(meta.id);
  const since = memory?.since ?? meta.since;
  const until = memory?.until ?? meta.until ?? null;
  const chip = memory ? sourceChip(memory.source, memory) : null;
  const dates = since ? (until ? pastRange({ since, until }) : sinceLabel(since)) : null;
  const label = [chip?.label, dates].filter(Boolean).join(" · ");
  if (!label) return null;
  return <MemoryChipView icon={chip?.icon ?? null} label={label} />;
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
