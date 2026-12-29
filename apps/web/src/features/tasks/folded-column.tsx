import type { DragEvent } from "react";
import { FoldRow } from "@otterflo/ui/components/fold-row";
import { taskStatusLabels, type TaskStatus } from "@otterflo/ui/lib/tasks";
import { useStoredState } from "@/lib/local-storage";

/*
 * Backlog and Done aren't columns until someone wants them: each is one quiet line at the foot of the
 * column beside it. A click opens it as a column, and a card dropped on it goes there.
 */

/** The statuses that fold, and the column whose foot they stand at. */
export const FOLDED_AT = { todo: "backlog", in_review: "done" } as const satisfies Partial<Record<TaskStatus, TaskStatus>>;

export type FoldedStatus = (typeof FOLDED_AT)[keyof typeof FOLDED_AT];

export const foldedAt = (status: TaskStatus): FoldedStatus | null => (status === "todo" || status === "in_review" ? FOLDED_AT[status] : null);

export const isFoldable = (status: TaskStatus): status is FoldedStatus => status === "backlog" || status === "done";

/** What the person opened or closed themselves. A status that isn't in it is as the page starts it. */
export type OpenColumns = Partial<Record<FoldedStatus, boolean>>;

const isOpenColumns = (value: unknown): value is OpenColumns =>
  Boolean(value) && typeof value === "object" && !Array.isArray(value) && Object.values(value as object).every((open) => typeof open === "boolean");

/** What stays open on this device, for all boards of a workspace. Due this week keeps its own: its Backlog and its Done are other ones. */
export function useOpenColumns(workspaceId: string, board: "all" | "due"): [OpenColumns, (status: FoldedStatus, open: boolean) => void] {
  const [open, setOpen] = useStoredState<OpenColumns>(`otterflo.tasks.${workspaceId}.${board === "due" ? "due-columns" : "columns"}`, {}, isOpenColumns);
  return [open, (status, next) => setOpen((current) => ({ ...current, [status]: next }))];
}

/** "Backlog 6" at the foot of a column. It stays in view under a long one. */
export function FoldedColumn({
  status,
  count,
  over,
  onOpen,
  onOver,
  onLeave,
  onDrop,
}: {
  status: FoldedStatus;
  /** Left out until it is known. */
  count?: string;
  /** A card is held over it. */
  over: boolean;
  onOpen: () => void;
  onOver: (event: DragEvent) => void;
  onLeave: () => void;
  onDrop: (event: DragEvent) => void;
}) {
  return (
    <div className="sticky bottom-0 z-10 -mt-1 bg-(--ground) pt-1 pb-1">
      <FoldRow
        data-status={status}
        label={taskStatusLabels[status]}
        count={count}
        open={false}
        onToggle={onOpen}
        dropTarget={over}
        // It lies in the column beside it, which takes drops too.
        onDragOver={(event) => {
          event.stopPropagation();
          onOver(event);
        }}
        onDragLeave={(event) => {
          event.stopPropagation();
          if (!event.currentTarget.contains(event.relatedTarget as Node | null)) onLeave();
        }}
        onDrop={(event) => {
          event.stopPropagation();
          onDrop(event);
        }}
      />
    </div>
  );
}
