import { Link } from "@tanstack/react-router";
import { toast } from "@otterflo/ui/components/sonner";
import { Tooltip, TooltipContent, TooltipTrigger } from "@otterflo/ui/components/tooltip";
import { HugeiconsIcon, LockIcon } from "@otterflo/ui/lib/icons";
import { at } from "@/lib/links";
import { useMemoryMutation } from "./api";
import { MemoryIcon } from "./memory-icon";
import { noteLead, trimFact, wasLine } from "./model";
import { PlaceChip } from "./place-chip";
import type { MemoryNote } from "./types";

/*
 * A memory line in a chat or a task's activity (contracts/memory.md, "The chat line"; Paper
 * "Memory · Chat · Remembered", 3WDM-0): one line, the memory mark, the fact in the text color and
 * the actions in the link color.
 *
 * - "Remembered: Alex wants weekly updates as three bullets, no tables · Undo" (only its person).
 * - "Remembered for Fernway: Launch day is December 29, 2026 (was December 15) · Undo".
 * - "Remembered for you: … · Share with Fernway · Undo" (the audience rule kept it personal).
 * - "Suggested for Hearth & Co.: … · Review" (Ask first).
 * - After Undo: "Forgotten · Restore".
 */

const ACTION = "shrink-0 font-medium text-link hover:underline disabled:opacity-60";

export function MemoryNoteLine({ workspaceId, note }: { workspaceId: string; note: MemoryNote }) {
  const memoryId = note.memory?.id ?? null;
  const undo = useMemoryMutation(workspaceId, (client, id: string) => client.forget(workspaceId, id));
  const restore = useMemoryMutation(workspaceId, (client, id: string) => client.restore(workspaceId, id));
  const share = useMemoryMutation(workspaceId, (client, id: string) => client.share(workspaceId, id));
  const { lead, place } = noteLead(note);
  const was = note.action === "replaced" ? wasLine(note.text, note.replacedText) : null;
  const shareTo = note.memory?.shareTo ?? null;
  const shareName = shareTo ? (shareTo.project?.name ?? shareTo.team?.name ?? null) : null;
  const busy = undo.isPending || restore.isPending || share.isPending;

  const onUndo = () =>
    memoryId &&
    undo.mutate(memoryId, {
      onError: (error) => toast.error("Couldn't undo it", { description: error.message }),
    });
  const onRestore = () =>
    memoryId &&
    restore.mutate(memoryId, {
      onSuccess: () => toast.success("Remembered it again"),
      onError: (error) => toast.error("Couldn't restore it", { description: error.message }),
    });
  const onShare = () =>
    memoryId &&
    share.mutate(memoryId, {
      onSuccess: (result) =>
        toast.success(result.status === "suggested" ? `Suggested to ${shareName ?? "the team folder"}` : `Shared with ${shareName ?? "the team folder"}`, {
          description: result.status === "suggested" ? "Someone there adds it or not." : "Agents working there use it from their next start.",
        }),
      onError: (error) => toast.error("Couldn't share it", { description: error.message }),
    });

  if (note.undone) {
    return (
      <div className="flex min-h-6 items-center gap-1.5 text-[13px] text-muted-foreground" data-memory-note={note.id}>
        <MemoryIcon className="size-3.5" />
        <span>Forgotten</span>
        {/* The API drops a forgotten fact's words from its line: then there is nothing to quote. */}
        {note.text.trim() ? <span className="min-w-0 truncate text-muted-foreground/70">“{trimFact(note.text)}”</span> : null}
        {memoryId && note.memory?.canUndo !== false ? (
          <>
            <span aria-hidden>·</span>
            <button type="button" className={ACTION} disabled={busy} onClick={onRestore}>
              Restore
            </button>
          </>
        ) : null}
      </div>
    );
  }

  return (
    <div className="flex min-h-6 flex-wrap items-center gap-x-1.5 gap-y-0.5 text-[13px] text-muted-foreground" data-memory-note={note.id}>
      <MemoryIcon className="size-3.5" />
      <span className="shrink-0">{place ? `${lead}` : `${lead}:`}</span>
      {place ? (
        <span className="flex shrink-0 items-center">
          <PlaceChip where={{ scope: note.scope, team: note.team, project: note.project }} className="h-5 bg-transparent px-0 pr-0 pl-0" />
          <span>:</span>
        </span>
      ) : null}
      <span className="min-w-0 text-foreground">
        {trimFact(note.text)}
        {was ? <span className="text-muted-foreground"> ({was})</span> : null}
      </span>
      {note.scope === "personal" || note.action === "kept_personal" ? (
        <Tooltip>
          <TooltipTrigger render={<span className="flex shrink-0 items-center" />}>
            <HugeiconsIcon icon={LockIcon} strokeWidth={1.75} aria-label="Only you see this" className="size-3" />
          </TooltipTrigger>
          <TooltipContent>Only you see this</TooltipContent>
        </Tooltip>
      ) : null}
      {note.action === "suggested" ? (
        <>
          <span aria-hidden>·</span>
          <Link {...at.guide()} className={ACTION}>
            Review
          </Link>
        </>
      ) : (
        <>
          {note.action === "kept_personal" && shareName && !note.memory?.hidden ? (
            <>
              <span aria-hidden>·</span>
              <button type="button" className={ACTION} disabled={busy} onClick={onShare}>
                Share with {shareName}
              </button>
            </>
          ) : null}
          {memoryId && note.memory?.canUndo !== false ? (
            <>
              <span aria-hidden>·</span>
              <button type="button" className={ACTION} disabled={busy} onClick={onUndo}>
                Undo
              </button>
            </>
          ) : null}
        </>
      )}
    </div>
  );
}
