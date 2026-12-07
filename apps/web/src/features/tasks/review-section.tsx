import { useQuery } from "@tanstack/react-query";
import { useNavigate } from "@tanstack/react-router";
import { useCallback, useEffect, useMemo, useState } from "react";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@otterflo/ui/components/alert-dialog";
import { Button } from "@otterflo/ui/components/button";
import { ShortcutScope } from "@otterflo/ui/components/kbd";
import { toast } from "@otterflo/ui/components/sonner";
import { Switch } from "@otterflo/ui/components/switch";
import { Tooltip, TooltipContent, TooltipTrigger } from "@otterflo/ui/components/tooltip";
import {
  ArrowDown01Icon,
  ArrowRight01Icon,
  ArrowTurnBackwardIcon,
  HugeiconsIcon,
  LinkSquare02Icon,
  Tick02Icon,
} from "@otterflo/ui/lib/icons";
import { cn } from "@otterflo/ui/lib/utils";
import { useActiveWorkspace } from "@/lib/api/use-workspace";
import { isBoolean, useStoredState } from "@/lib/local-storage";
import type { StorageClient } from "@/lib/storage/client";
import { useTreeState, useWorkspaceStorage } from "@/lib/storage/workspace-storage";
import { nodeAtPath, type TreeNode } from "@/lib/tree/tree-state";
import { fileTextQuery } from "@/features/files/content";
import { useAgentReview } from "@/features/files/editor/use-review";
import { displayNameAt, displayNameOfPath, fileRoleAt } from "@/features/files/display-name";
import { NodeIcon } from "@/features/files/node-icon";
import { fileKind, isTextKind } from "@/features/files/file-kinds";
import { filesStore, useFilesState } from "@/features/files/files-store";
import { nodeTarget } from "@/features/files/open-node";
import type { AgentChanges } from "@/features/files/review";
import { useFileActions } from "@/features/files/use-file-actions";
import { baseName, plural } from "./format";
import { diffRows } from "./text-helpers";
import type { Run } from "./types";
import { ReviewAllBar } from "@/features/swarms/review-all";

/*
 * In review (W18): the files the agent changed, each with what it changed, and one Keep / Rewind
 * bar for all of them. Keep and Rewind are the files feature's own (W05): Keep marks the agent's
 * versions as reviewed, Rewind restores the version from before them.
 */

interface PendingFile {
  path: string;
  node: TreeNode;
  changes: AgentChanges;
}

export function ReviewSection({
  run,
  onMarkDone,
  marking,
}: {
  run: Run;
  /** Marks the task Done. */
  onMarkDone: () => Promise<boolean>;
  marking: boolean;
}) {
  const { workspace } = useActiveWorkspace();
  const tree = useTreeState();
  const actions = useFileActions();
  const store = filesStore(workspace.id);
  const [markDone, setMarkDone] = useStoredState("otterflo.tasks.mark-done-after-keep", true, isBoolean);
  const [pending, setPending] = useState<Readonly<Record<string, PendingFile | null>>>({});
  const [expanded, setExpanded] = useState<string | null>(run.changedFiles[0] ?? null);
  const [busy, setBusy] = useState<"keep" | "rewind" | null>(null);
  const [confirmDelete, setConfirmDelete] = useState<PendingFile[] | null>(null);

  const report = useCallback((path: string, file: PendingFile | null) => {
    setPending((current) => (current[path] === file ? current : { ...current, [path]: file }));
  }, []);

  const waiting = useMemo(() => Object.values(pending).filter((file): file is PendingFile => file !== null), [pending]);
  const files = run.changedFiles;

  async function keep() {
    setBusy("keep");
    for (const file of waiting) store.keep(file.node.id, file.changes.latestVersion);
    if (waiting.length > 0) toast.success(waiting.length === 1 ? `Kept ${displayNameOfPath(waiting[0]!.path)}` : `Kept ${waiting.length} files`);
    if (markDone) await onMarkDone();
    setBusy(null);
  }

  async function rewind(confirmed = false) {
    const created = waiting.filter((file) => file.changes.baseVersion === null);
    if (created.length > 0 && !confirmed) {
      setConfirmDelete(created);
      return;
    }
    setConfirmDelete(null);
    setBusy("rewind");
    let rewound = 0;
    for (const file of waiting) {
      const ok = file.changes.baseVersion === null ? await actions.remove(file.node.id) : await actions.restore(file.node.id, file.changes.baseVersion);
      if (ok) rewound += 1;
    }
    setBusy(null);
    if (rewound > 0) toast(rewound === 1 ? `Rewound ${displayNameOfPath(waiting[0]!.path)}` : `Rewound ${rewound} files`);
  }

  const allReviewed = files.length > 0 && files.every((path) => pending[path] === null);

  return (
    <div className="flex w-full max-w-[640px] flex-col gap-4">
      <div className="flex items-center gap-1.5 pt-1">
        <h2 className="text-sm font-semibold text-foreground">Changed files</h2>
        <span className="text-sm text-muted-foreground">{files.length}</span>
      </div>

      {files.length > 0 ? (
        <div className="flex flex-col overflow-hidden rounded-xl border border-border">
          {files.map((path, index) => (
            <ChangedFileRow
              key={path}
              path={path}
              node={nodeAtPath(tree, path)}
              treeLoaded={tree.loaded}
              first={index === 0}
              open={expanded === path}
              onToggle={() => setExpanded((current) => (current === path ? null : path))}
              onReport={report}
            />
          ))}
        </div>
      ) : (
        <p className="text-sm text-muted-foreground">The agent didn't change any files.</p>
      )}

      <ShortcutScope className="flex h-11 w-full items-center gap-2 rounded-xl border border-border bg-background pr-2 pl-3">
        {waiting.length > 0 ? (
          <>
            <label className="flex min-w-0 flex-1 cursor-default items-center gap-2 text-sm text-foreground">
              <Switch checked={markDone} onCheckedChange={(checked) => setMarkDone(Boolean(checked))} />
              Mark done after keeping
            </label>
            <Button variant="ghost" shortcut="mod+backspace" loading={busy === "rewind"} disabled={busy !== null} onClick={() => void rewind()}>
              <HugeiconsIcon icon={ArrowTurnBackwardIcon} strokeWidth={1.75} data-icon="inline-start" className="size-3.5" />
              Rewind
            </Button>
            <Button shortcut="mod+enter" loading={busy === "keep" || marking} disabled={busy !== null} onClick={() => void keep()}>
              <HugeiconsIcon icon={Tick02Icon} strokeWidth={2} data-icon="inline-start" className="size-3.5" />
              Keep
            </Button>
          </>
        ) : (
          <>
            <span className="min-w-0 flex-1 text-sm text-muted-foreground">
              {allReviewed || files.length === 0 ? "Nothing left to review" : "Checking the changes"}
            </span>
            <Button shortcut="mod+enter" loading={marking} onClick={() => void onMarkDone()}>
              <HugeiconsIcon icon={Tick02Icon} strokeWidth={2} data-icon="inline-start" className="size-3.5" />
              Mark done
            </Button>
          </>
        )}
      </ShortcutScope>

      {/* A lead's review: Keep all or Rewind all, its agents' files with its own (features/swarms). */}
      <ReviewAllBar run={run} leadFiles={waiting.length} />

      <AlertDialog open={confirmDelete !== null} onOpenChange={(open) => !open && setConfirmDelete(null)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Rewind the agent's changes?</AlertDialogTitle>
            <AlertDialogDescription>
              {confirmDelete && confirmDelete.length === 1
                ? `${displayNameOfPath(confirmDelete[0]!.path)} is new, so rewinding deletes it. The other files go back to their versions from before the run.`
                : `${plural(confirmDelete?.length ?? 0, "file is", "files are")} new, so rewinding deletes them. The other files go back to their versions from before the run.`}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <AlertDialogAction variant="destructive" shortcut="mod+backspace" onClick={() => void rewind(true)}>
              Rewind
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}

function ChangedFileRow({
  path,
  node,
  treeLoaded,
  first,
  open,
  onToggle,
  onReport,
}: {
  path: string;
  node: TreeNode | undefined;
  treeLoaded: boolean;
  first: boolean;
  open: boolean;
  onToggle: () => void;
  onReport: (path: string, file: PendingFile | null) => void;
}) {
  const { workspace } = useActiveWorkspace();
  const session = useWorkspaceStorage();
  const files = useFilesState(workspace.id);
  const navigate = useNavigate();
  const tree = useTreeState();
  const fileName = node?.name ?? baseName(path);
  // The name Files shows (W74); the kind still comes from the real name.
  const name = displayNameAt(fileName, path);
  const kind = fileKind(fileName, node?.mediaType);
  const review = useAgentReview(session?.storage ?? null, workspace.id, node, kind, node ? (files.kept[node.id] ?? null) : null);

  useEffect(() => {
    if (!treeLoaded) return;
    onReport(path, node && review ? { path, node, changes: review.changes } : null);
  }, [path, node, review, treeLoaded, onReport]);

  const added = review?.hunks.reduce((sum, hunk) => sum + hunk.added, 0) ?? 0;
  const removed = review?.hunks.reduce((sum, hunk) => sum + hunk.removed, 0) ?? 0;
  const isNew = review?.changes.baseVersion === null;
  const text = isTextKind(kind) && kind !== "csv" && kind !== "tsv";

  return (
    <div className={cn("flex flex-col", !first && "border-t border-border")}>
      <div className="group/file flex h-10 shrink-0 items-center gap-2.5 pr-3 pl-2.5">
        <button
          type="button"
          className="-my-1 -ml-1 flex min-w-0 flex-1 items-center gap-2.5 rounded-md py-1 pl-1 text-left outline-none focus-visible:bg-accent"
          aria-expanded={open}
          disabled={!node}
          onClick={onToggle}
        >
          <span className="flex size-6 shrink-0 items-center justify-center rounded-sm border border-border bg-muted text-foreground">
            <NodeIcon name={fileName} mediaType={node?.mediaType} role={fileRoleAt(fileName, path)} strokeWidth={1.75} className="size-3.5" />
          </span>
          <span className="truncate text-sm font-medium text-foreground">{name}</span>
          {isNew ? <span className="shrink-0 text-xs text-muted-foreground">New</span> : null}
        </button>
        {!node ? (
          <span className="shrink-0 text-xs text-muted-foreground">{treeLoaded ? "Not in the files now" : ""}</span>
        ) : review ? (
          <span className="shrink-0 text-xs whitespace-nowrap text-muted-foreground tabular-nums">
            {review.sheet ? (
              plural(review.sheet.count, "cell", "cells")
            ) : (
              <>
                <span className="font-medium text-success">+{added}</span>
                {removed > 0 ? <> −{removed}</> : null}
              </>
            )}
          </span>
        ) : (
          <span className="shrink-0 text-xs text-muted-foreground">Reviewed</span>
        )}
        {node ? (
          <Tooltip>
            <TooltipTrigger
              render={
                <Button
                  variant="ghost"
                  size="icon-sm"
                  aria-label={`Open ${name}`}
                  className="opacity-0 group-hover/file:opacity-100 focus-visible:opacity-100"
                  onClick={() => void navigate(nodeTarget(tree, node))}
                />
              }
            >
              <HugeiconsIcon icon={LinkSquare02Icon} strokeWidth={1.5} />
            </TooltipTrigger>
            <TooltipContent>Open in Files</TooltipContent>
          </Tooltip>
        ) : null}
        {node ? (
          <button
            type="button"
            aria-label={open ? "Hide the changes" : "Show the changes"}
            className="flex size-6 shrink-0 items-center justify-center rounded-sm text-muted-foreground outline-none hover:text-foreground focus-visible:bg-accent focus-visible:text-foreground"
            onClick={onToggle}
          >
            <HugeiconsIcon icon={open ? ArrowDown01Icon : ArrowRight01Icon} strokeWidth={1.75} className="size-3.5" />
          </button>
        ) : null}
      </div>
      {open && node && review && session ? (
        text ? (
          <TextDiff storage={session.storage} workspaceId={workspace.id} nodeId={node.id} base={review.changes.baseVersion} latest={review.changes.latestVersion} />
        ) : (
          <p className="px-3 pb-3 text-xs text-muted-foreground">Open the file to see what changed.</p>
        )
      ) : null}
    </div>
  );
}

const MAX_ROWS = 40;

function TextDiff({
  storage,
  workspaceId,
  nodeId,
  base,
  latest,
}: {
  storage: StorageClient;
  workspaceId: string;
  nodeId: string;
  base: number | null;
  latest: number;
}) {
  const before = useQuery({ ...fileTextQuery(storage, workspaceId, nodeId, base), enabled: base !== null });
  const after = useQuery(fileTextQuery(storage, workspaceId, nodeId, latest));
  const rows = useMemo(() => {
    if (after.data === undefined || (base !== null && before.data === undefined)) return null;
    return diffRows(base === null ? "" : before.data!.text, after.data.text);
  }, [before.data, after.data, base]);

  if (!rows) return <div className="mx-3 mb-3 h-10 animate-pulse rounded-md bg-muted" aria-busy="true" />;
  const shown = rows.slice(0, MAX_ROWS);
  return (
    <div className="flex flex-col pb-2 font-mono text-xs leading-5">
      {shown.map((row, index) =>
        row.kind === "gap" ? (
          <div key={index} className="px-3 text-muted-foreground select-none" aria-hidden>
            ⋯
          </div>
        ) : row.kind === "added" ? (
          <div key={index} className="flex bg-agent-tint">
            <span className="w-0.5 shrink-0 bg-agent" />
            <span className="flex min-w-0 flex-1 gap-2 pr-3 pl-2.5">
              <span className="w-2.5 shrink-0 text-agent-foreground">+</span>
              <span className="min-w-0 flex-1 break-words whitespace-pre-wrap text-foreground">{row.text || "\u00a0"}</span>
            </span>
          </div>
        ) : (
          <div key={index} className="flex gap-2 px-3">
            <span className="w-2.5 shrink-0 text-muted-foreground">{row.kind === "removed" ? "−" : ""}</span>
            <span
              className={cn(
                "min-w-0 flex-1 break-words whitespace-pre-wrap text-muted-foreground",
                row.kind === "removed" && row.text.trim() && "line-through",
              )}
            >
              {row.text || "\u00a0"}
            </span>
          </div>
        ),
      )}
      {rows.length > MAX_ROWS ? (
        <div className="px-3 pt-1 font-sans text-xs text-muted-foreground">{plural(rows.length - MAX_ROWS, "more line", "more lines")} in the file</div>
      ) : null}
    </div>
  );
}
