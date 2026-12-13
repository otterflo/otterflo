import { useQuery } from "@tanstack/react-query";
import { useMemo, useState } from "react";
import { Button, buttonVariants } from "@otterflo/ui/components/button";
import { FileValidationIcon, HugeiconsIcon } from "@otterflo/ui/lib/icons";
import { cn } from "@otterflo/ui/lib/utils";
import { agentDisplayName } from "@/lib/agents";
import { useActiveWorkspace } from "@/lib/api/use-workspace";
import { useTreeState } from "@/lib/storage/workspace-storage";
import type { TreeState } from "@/lib/tree/tree-state";
import { openingHref, openingOf, useCurrentActivity } from "@/shell/open-item";
import { fileRoleAt } from "@/features/files/display-name";
import { NodeIcon } from "@/features/files/node-icon";
import { useReviewActions, useToReview } from "@/features/runs/use-review";
import type { ReviewFile } from "@/features/runs/to-review";
import { taskQuery } from "@/features/tasks/queries";
import { openHere } from "./item-cards/item-card";
import { useChatItems } from "./item-cards/item-context";
import { folderLabel } from "./format";
import { reviewRows, type ReviewRow } from "./review-rows";
import { useChangeLine, useSeen } from "./use-change-line";

/*
 * The decision beside the files a run changed (First Light, "File review"): each thing still
 * waiting for its person's Keep or Rewind, in one card under the answer, with Rewind (quiet) and
 * Keep (filled) at its right, so the decision stays next to the work even with the work line
 * folded. A file is a row; a task's file shows as the task, and a design's files as the design
 * (./review-rows.ts). The second line says what changed ("1 change · Shipping deadline",
 * ./change-lines.ts), read once the row is on screen. Keep and Rewind act as the Running
 * popover's do (features/runs/use-review.ts); once kept or rewound a row leaves the card, and the
 * run's other files stay chips.
 *
 * The finished run's folded line offers the first of them too: View changes (First Light, "Agent
 * activity").
 */

export interface FileReviewCardProps {
  files: readonly ReviewFile[];
  /** The workspace's tree: which files are tasks, and which belong to a design. */
  tree: TreeState;
  /** The row's address, so ⌘ or Ctrl or the middle button opens it in a new tab. */
  hrefOf?: (row: ReviewRow) => string | undefined;
  onOpen: (row: ReviewRow) => void;
}

/** The card, with Keep and Rewind acting on the workspace's files. */
export function FileReviewCard(props: FileReviewCardProps) {
  const review = useReviewActions();
  const [busy, setBusy] = useState<ReadonlySet<string>>(new Set());
  const act = (row: ReviewRow, action: (files: readonly ReviewFile[]) => unknown) => {
    setBusy((previous) => new Set(previous).add(row.key));
    void Promise.resolve(action(row.files)).finally(() =>
      setBusy((previous) => {
        const next = new Set(previous);
        next.delete(row.key);
        return next;
      }),
    );
  };
  return <FileReviewCardView {...props} busy={busy} onKeep={(row) => act(row, review.keepAll)} onRewind={(row) => act(row, review.rewindAll)} />;
}

/** The card as it shows: files and handlers in, nothing kept or rewound here (the run view's gallery draws it). */
export function FileReviewCardView({
  files,
  tree,
  hrefOf,
  onOpen,
  onKeep,
  onRewind,
  busy,
}: FileReviewCardProps & {
  onKeep: (row: ReviewRow) => void;
  onRewind: (row: ReviewRow) => void;
  /** Rows (by key) whose Keep or Rewind is under way. */
  busy?: ReadonlySet<string>;
}) {
  const rows = useMemo(() => reviewRows(files, tree), [files, tree]);
  return (
    <ul aria-label="Changes waiting for Keep or Rewind" className="flex flex-col rounded-xl border border-border bg-background">
      {rows.map((row) => (
        <ReviewRowItem
          key={row.key}
          row={row}
          tree={tree}
          href={hrefOf?.(row)}
          pending={busy?.has(row.key) ?? false}
          onOpen={() => onOpen(row)}
          onKeep={() => onKeep(row)}
          onRewind={() => onRewind(row)}
        />
      ))}
    </ul>
  );
}

function ReviewRowItem({
  row,
  tree,
  href,
  pending,
  onOpen,
  onKeep,
  onRewind,
}: {
  row: ReviewRow;
  tree: TreeState;
  href: string | undefined;
  pending: boolean;
  onOpen: () => void;
  onKeep: () => void;
  onRewind: () => void;
}) {
  const [ref, seen] = useSeen();
  const line = useChangeLine(row, tree, seen);
  const name = row.name;
  return (
    <li ref={ref} data-review-row={row.kind} className="flex min-h-[72px] items-center gap-2.5 border-t border-border px-4 py-3 first:border-t-0">
      <RowIcon row={row} />
      <div className="flex min-w-0 flex-1 flex-col gap-0.5">
        {href ? (
          <a
            href={href}
            title={row.path}
            onClick={(event) => openHere(event, onOpen)}
            className="truncate rounded-sm text-sm font-medium tracking-[-0.01em] text-foreground no-underline outline-none hover:underline focus-visible:underline"
          >
            {name}
          </a>
        ) : (
          <button
            type="button"
            title={row.path}
            onClick={onOpen}
            className="truncate text-left text-sm font-medium tracking-[-0.01em] text-foreground outline-none hover:underline focus-visible:underline"
          >
            {name}
          </button>
        )}
        <span className="truncate text-xs text-muted-foreground">{line ?? reviewLine({ path: row.path, agent: row.files[0]?.agent ?? null })}</span>
      </div>
      <Button variant="ghost" className="h-8 px-2.5 text-xs" disabled={pending} onClick={onRewind} aria-label={`Rewind ${name}`}>
        Rewind
      </Button>
      <Button className="h-8 px-2.5 text-xs" disabled={pending} onClick={onKeep} aria-label={`Keep ${name}`}>
        Keep
      </Button>
    </li>
  );
}

const ICON = "size-5 shrink-0";

/** A file's own mark, a task's status, a design's mark. */
function RowIcon({ row }: { row: ReviewRow }) {
  if (row.kind === "task" && row.taskKey) return <TaskRowIcon taskKey={row.taskKey} name={row.node.name} />;
  if (row.kind === "design") return <NodeIcon name={row.node.name} role="design" strokeWidth={1.75} className={ICON} />;
  const file = row.files[0]!;
  return <NodeIcon name={file.name} mediaType={file.node.mediaType} role={fileRoleAt(file.name, file.path)} strokeWidth={1.75} className={ICON} />;
}

/** A task's status icon, as its list shows it (the task item cards read the same query). */
function TaskRowIcon({ taskKey, name }: { taskKey: string; name: string }) {
  const { workspace } = useActiveWorkspace();
  const task = useQuery({ ...taskQuery(workspace.id, taskKey), retry: false, retryOnMount: false, refetchInterval: false });
  return <NodeIcon name={name} role="task" status={task.data?.status ?? null} strokeWidth={1.75} className={ICON} />;
}

/** "Changed by Otterflo · Hearth & Co. / Holiday drop": who changed it and where it is, until the line can say what changed. */
export function reviewLine(file: { path: string; agent: ReviewFile["agent"] | null }): string {
  const folder = folderLabel(file.path);
  const who = file.agent ? `Changed by ${agentDisplayName(file.agent)}` : "Changed";
  return folder ? `${who} · ${folder}` : who;
}

/**
 * What of a run still waits for the reader's Keep or Rewind, among the files it changed. A
 * gallery gives its own (ChatItems `review`); with only a tree of its own, nothing waits.
 */
export function useWaitingFiles(runId: string | null, paths: readonly string[]): ReviewFile[] {
  const items = useChatItems();
  const toReview = useToReview();
  return useMemo(() => {
    if (!runId) return [];
    const given = items?.review;
    return waitingOfRun(given ?? (items?.tree ? [] : toReview.ofRun(runId)), runId, paths);
  }, [runId, paths, items?.review, items?.tree, toReview]);
}

/** Of the files that wait, the ones this run made and still names among its changed files. */
export function waitingOfRun(files: readonly ReviewFile[], runId: string, paths: readonly string[]): ReviewFile[] {
  return files.filter((file) => file.runId === runId && paths.includes(file.path));
}

/**
 * View changes (First Light, "Agent activity"), at the right of a finished run's folded line while
 * something it changed waits for the reader: it opens the first row of the review card, with its
 * changes, as clicking that row's name does. A real link, so ⌘ or Ctrl opens it in a new tab.
 */
export function ViewChanges({ runId, paths, openPath }: { runId: string; paths: readonly string[]; openPath: (path: string) => void }) {
  const items = useChatItems();
  const live = useTreeState();
  const tree = items?.tree ?? live;
  const { workspace } = useActiveWorkspace();
  const from = useCurrentActivity();
  const waiting = useWaitingFiles(runId, paths);
  const first = useMemo(() => reviewRows(waiting, tree)[0], [waiting, tree]);
  if (!first) return null;
  const href = openingHref(workspace.slug, openingOf(from, { kind: "node", node: first.node }, { tree, chat: items?.chatId }));
  return <ViewChangesLink row={first} href={href} onOpen={() => openPath(first.path)} />;
}

/** The button itself, for a row: a link styled as a small tinted button, its icon first. */
export function ViewChangesLink({ row, href, onOpen }: { row: ReviewRow; href: string; onOpen: () => void }) {
  return (
    <a
      href={href}
      data-view-changes=""
      title={`Open ${row.name} with its changes`}
      onClick={(event) => openHere(event, onOpen)}
      className={cn(
        buttonVariants({ variant: "ghost", size: "sm" }),
        "ml-auto bg-tint text-tint-foreground no-underline hover:bg-tint-hover focus-visible:bg-tint-hover",
      )}
    >
      <HugeiconsIcon icon={FileValidationIcon} strokeWidth={1.75} data-icon="inline-start" aria-hidden />
      View changes
    </a>
  );
}
