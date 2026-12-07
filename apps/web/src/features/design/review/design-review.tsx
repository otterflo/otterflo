import { useQueries, useQuery } from "@tanstack/react-query";
import { useMemo, useState } from "react";
import { Button } from "@otterflo/ui/components/button";
import { Popover, PopoverContent, PopoverTrigger } from "@otterflo/ui/components/popover";
import { Skeleton } from "@otterflo/ui/components/skeleton";
import { toast } from "@otterflo/ui/components/sonner";
import { Textarea } from "@otterflo/ui/components/textarea";
import { HugeiconsIcon, ShapesIcon, Tick02Icon } from "@otterflo/ui/lib/icons";
import { cn } from "@otterflo/ui/lib/utils";
import { useActiveWorkspace } from "@/lib/api/use-workspace";
import { useTreeState, useWorkspaceStorage } from "@/lib/storage/workspace-storage";
import { nodeAtPath } from "@/lib/tree/tree-state";
import { useOpenItem } from "@/shell/use-open-item";
import { openHere } from "@/features/chats/item-cards/item-card";
import { fileTextQuery } from "@/features/files/content";
import { useAddComment, useUpdateTask } from "@/features/tasks/queries";
import type { Task } from "@/features/tasks/types";
import { designFiles } from "../model/design-files";
import { thumbnailLayout } from "../new-design/thumbnails";
import { designChecksQuery } from "./api";
import { artboardSummary, canvasOrder } from "./artboard-summary";
import { beforeYouApprove, canReview, changesComment, designPathOf, reviewerOf, type CheckRow } from "./checks";

const THUMBS = 6;
const THUMB_BOX = { width: 320, height: 64 };

/**
 * A design request's review (W109), on its task page: the design card with its artboards and
 * Open, then "Before you approve" from the design's checks.
 */
export function DesignReview({ task }: { task: Task }) {
  const { workspace } = useActiveWorkspace();
  const tree = useTreeState();
  const opener = useOpenItem();
  const path = designPathOf(task);
  const node = path ? nodeAtPath(tree, path) : undefined;
  const files = useMemo(() => (node ? designFiles(tree, node.id) : null), [tree, node]);
  const checks = useQuery({ ...designChecksQuery(workspace.id, node?.id ?? ""), enabled: Boolean(node) });

  if (!path) return null;
  const name = path.split("/").pop() ?? path;

  return (
    <div className="flex max-w-[600px] flex-col gap-4 pt-1">
      <div className="flex flex-col overflow-hidden rounded-lg border border-border">
        <Thumbnails artboards={files?.artboards.map((artboard) => artboard.node) ?? []} />
        <div className="flex h-10 shrink-0 items-center gap-2 border-t border-border pr-2.5 pl-3">
          <HugeiconsIcon icon={ShapesIcon} strokeWidth={1.75} aria-hidden className="size-3.5 shrink-0 text-foreground" />
          <span className="min-w-0 flex-1 truncate text-sm font-medium text-foreground">{name}</span>
          {node ? (
            <>
              <span className="shrink-0 text-xs text-muted-foreground">
                {files?.artboards.length ?? 0} {files?.artboards.length === 1 ? "artboard" : "artboards"}
              </span>
              {/* Where it opens from the task page (shell/open-item.ts): full width in Design. */}
              <a
                href={opener.href({ kind: "node", node })}
                onClick={(event) => openHere(event, () => opener.open({ kind: "node", node }))}
                className="flex h-5 shrink-0 items-center rounded-[4px] bg-tint px-1.5 text-2xs font-medium text-tint-foreground outline-none hover:bg-tint-hover focus-visible:bg-tint-hover"
              >
                Open
              </a>
            </>
          ) : (
            <span className="shrink-0 text-xs text-muted-foreground">{tree.loaded ? "Not found" : "Loading…"}</span>
          )}
        </div>
      </div>

      {node ? (
        <div className="flex flex-col gap-1">
          <span className="pb-0.5 text-xs font-semibold text-foreground">Before you approve</span>
          {checks.isPending ? (
            <>
              <Skeleton className="my-[7px] h-3 w-48" />
              <Skeleton className="my-[7px] h-3 w-56" />
              <Skeleton className="my-[7px] h-3 w-40" />
            </>
          ) : checks.isError ? (
            <p className="py-1 text-xs text-muted-foreground">Couldn't run the checks. Open the design to look it over.</p>
          ) : (
            beforeYouApprove(checks.data).map((row) => <CheckLine key={row.id} row={row} />)
          )}
        </div>
      ) : null}
    </div>
  );
}

function CheckLine({ row }: { row: CheckRow }) {
  return (
    <div className="flex h-[26px] shrink-0 items-center gap-2">
      {row.ok ? (
        <HugeiconsIcon icon={Tick02Icon} strokeWidth={1.75} aria-hidden className="size-4 shrink-0 text-success" />
      ) : (
        <span aria-hidden className="flex size-4 shrink-0 items-center justify-center">
          <span className="size-2 rounded-full bg-primary" />
        </span>
      )}
      <span className="min-w-0 flex-1 truncate text-sm text-foreground">{row.label}</span>
      <span className={cn("shrink-0 text-xs", row.ok ? "text-muted-foreground" : "text-tint-foreground")}>{row.detail}</span>
    </div>
  );
}

/** The artboards as boxes at their real proportions, one scale for all, colored by their backgrounds. */
function Thumbnails({ artboards }: { artboards: { id: string; version?: number | null }[] }) {
  const { workspace } = useActiveWorkspace();
  const session = useWorkspaceStorage();
  const texts = useQueries({
    queries: session ? artboards.slice(0, THUMBS * 2).map((artboard) => fileTextQuery(session.storage, workspace.id, artboard.id, artboard.version ?? null)) : [],
  });
  const summaries = canvasOrder(texts.flatMap((query) => (query.data ? [artboardSummary(query.data.text)].filter((item) => item !== null) : []))).slice(0, THUMBS);
  const layout = summaries.length > 0 ? thumbnailLayout(summaries, THUMB_BOX, 10) : null;

  return (
    <div className="flex h-[88px] shrink-0 items-center justify-center bg-muted p-3" aria-hidden>
      {layout ? (
        <div className="relative shrink-0" style={THUMB_BOX}>
          {layout.rects.map((rect) => {
            const summary = summaries[rect.index]!;
            return (
              <span
                key={rect.index}
                className="absolute rounded-[2px] shadow-[inset_0_0_0_1px_rgb(0_0_0/0.08)]"
                style={{ left: rect.x, top: rect.y, width: rect.width, height: rect.height, background: summary.background ?? "var(--background)" }}
              />
            );
          })}
        </div>
      ) : artboards.length > 0 ? (
        <Skeleton className="h-14 w-40" />
      ) : null}
    </div>
  );
}

/**
 * Request changes ⇧⌘↵ and Approve ⌘↵ (W109). Only the reviewer sees them; with no reviewer,
 * anyone who can edit the task does. Approve moves the task to Done; Request changes moves it
 * back to In progress with a comment saying what to change. The bar spans the page;
 * `className` places its buttons, in line with the page's column.
 */
export function DesignReviewFooter({ task, shortcuts = true, className }: { task: Task; shortcuts?: boolean; className?: string }) {
  const { me, workspace } = useActiveWorkspace();
  const update = useUpdateTask(workspace.id);
  const comment = useAddComment(workspace.id, task.id ?? "");
  const [asking, setAsking] = useState(false);
  const [note, setNote] = useState("");
  const reviewer = reviewerOf(task);
  if (!designPathOf(task) || !task.id) return null;
  if (!canReview({ reviewerId: reviewer?.id ?? null, me: me.user.id, canEdit: !task.error, status: task.status })) return null;

  const approve = async () => {
    try {
      await update.mutateAsync({ task, input: { status: "done" } });
      toast.success(`${task.id} is approved`);
    } catch {
      // useUpdateTask says what went wrong.
    }
  };

  const requestChanges = async () => {
    try {
      await update.mutateAsync({ task, input: { status: "in_progress" } });
      await comment.mutateAsync(changesComment(note));
      setAsking(false);
      setNote("");
      toast.success(`Changes requested on ${task.id}`);
    } catch {
      // The hooks say what went wrong.
    }
  };

  const busy = update.isPending || comment.isPending;
  return (
    <div className="sticky bottom-0 z-10 mt-auto shrink-0 border-t border-border bg-background py-3">
      <div className={cn("flex items-center gap-2 px-10", className)}>
        <Popover open={asking} onOpenChange={setAsking}>
          <PopoverTrigger
            render={
              <Button variant="outline" shortcut={shortcuts ? "shift+mod+enter" : undefined} disabled={busy} className="max-w-[296px] flex-1">
                Request changes
              </Button>
            }
          />
          <PopoverContent side="top" align="start" className="w-80 gap-2 p-3" data-shortcut-scope="">
            <span className="text-xs font-medium text-foreground">What should change?</span>
            <Textarea
              autoFocus
              value={note}
              onChange={(event) => setNote(event.target.value)}
              placeholder="Make the date bigger on the Story."
              aria-label="What should change"
              rows={3}
              maxLength={2000}
              className="text-sm"
            />
            <div className="flex justify-end gap-2">
              <Button variant="ghost" size="sm" onClick={() => setAsking(false)}>
                Cancel
              </Button>
              <Button size="sm" shortcut="mod+enter" loading={busy} onClick={() => void requestChanges()}>
                Request changes
              </Button>
            </div>
          </PopoverContent>
        </Popover>
        <Button shortcut={shortcuts ? "mod+enter" : undefined} loading={update.isPending && !asking} disabled={busy} onClick={() => void approve()} className="max-w-[296px] flex-1">
          <HugeiconsIcon icon={Tick02Icon} strokeWidth={2} data-icon="inline-start" />
          Approve
        </Button>
      </div>
    </div>
  );
}
