import { useQuery } from "@tanstack/react-query";
import { useMemo, useRef, useState } from "react";
import { Button } from "@otterflo/ui/components/button";
import { Popover, PopoverContent, PopoverTrigger } from "@otterflo/ui/components/popover";
import { Skeleton } from "@otterflo/ui/components/skeleton";
import { toast } from "@otterflo/ui/components/sonner";
import { Textarea } from "@otterflo/ui/components/textarea";
import { ThingCard } from "@otterflo/ui/components/thing-card";
import { AlertCircleIcon, HugeiconsIcon, Tick02Icon } from "@otterflo/ui/lib/icons";
import { openHere } from "@/features/chats/item-cards/item-card";
import { DesignImage } from "@/features/chats/item-cards/records/pictures";
import { DesignNodeIcon } from "@/features/design/kinds/kind-icon";
import { designFiles } from "@/features/design/model/design-files";
import { designChecksQuery } from "@/features/design/review/api";
import { beforeYouApprove, changesComment, designPathOf, type CheckRow } from "@/features/design/review/checks";
import { DesignIcon } from "@/features/files/file-icon";
import { useActiveWorkspace } from "@/lib/api/use-workspace";
import { useTreeState } from "@/lib/storage/workspace-storage";
import { nodeAtPath } from "@/lib/tree/tree-state";
import { useOpenItem } from "@/shell/use-open-item";
import { baseName, plural } from "./format";
import { useAddComment } from "./queries";
import type { Task, UpdateTaskInput } from "./types";

/*
 * A design request: the task names the design somebody asked for, and its reviewer says yes to it or what
 * should change. The design stands under the description with what to know before a yes; the two answers
 * are at the task's title (./task-action.tsx).
 */

/** The design a task asks for: how it looks, and what to know before saying yes to it. */
export function DesignToApprove({ task }: { task: Task }) {
  const { workspace } = useActiveWorkspace();
  const tree = useTreeState();
  const opener = useOpenItem();
  const path = designPathOf(task);
  const node = path ? nodeAtPath(tree, path) : undefined;
  const artboards = useMemo(() => (node ? designFiles(tree, node.id).artboards.length : 0), [tree, node]);
  const finished = task.status === "done" || task.status === "canceled";
  const checks = useQuery({ ...designChecksQuery(workspace.id, node?.id ?? ""), enabled: node !== undefined && !finished });
  if (!path) return null;
  const name = baseName(path);
  if (!node) {
    return (
      <ThingCard icon={<DesignIcon className="size-4" />} title={name} note={tree.loaded ? "Not found" : "Loading…"} />
    );
  }
  const item = { kind: "node", node } as const;
  return (
    <section aria-label={`Design: ${name}`} className="min-w-0 overflow-clip rounded-xl border border-line-raised bg-card">
      <a
        href={opener.href(item)}
        aria-label={`Open ${name}`}
        onClick={(event) => openHere(event, () => opener.open(item))}
        className="group/design block outline-none hover:bg-accent focus-visible:bg-accent"
      >
        <span className="flex h-44 min-w-0 overflow-hidden border-b border-line-subtle bg-muted">
          <DesignImage designId={node.id} workspaceId={workspace.id} tree={tree} fallback={<DesignNodeIcon nodeId={node.id} className="m-auto size-8" />} fills />
        </span>
        <span className="flex min-h-[46px] items-center gap-2.5 px-3.5 text-sm">
          <DesignNodeIcon nodeId={node.id} className="size-4 shrink-0" />
          <bdi className="min-w-0 flex-1 truncate font-medium text-foreground">{name}</bdi>
          <span className="shrink-0 text-xs text-muted-foreground tabular-nums">{plural(artboards, "artboard", "artboards")}</span>
        </span>
      </a>
      {finished ? null : (
        <div className="flex flex-col border-t border-line-subtle px-3.5 py-2">
          {checks.isPending ? (
            ["w-28", "w-44", "w-32"].map((width) => (
              <div key={width} className="flex h-7 items-center">
                <Skeleton className={`h-3 ${width}`} />
              </div>
            ))
          ) : checks.isError ? (
            <p className="py-1 text-sm text-muted-foreground">Couldn't check it. Open the design to look it over.</p>
          ) : (
            <ul aria-label="Before you approve">
              {beforeYouApprove(checks.data).map((row) => (
                <Check key={row.id} row={row} />
              ))}
            </ul>
          )}
        </div>
      )}
    </section>
  );
}

function Check({ row }: { row: CheckRow }) {
  return (
    <li className="flex min-h-7 items-center gap-2.5 text-sm">
      <HugeiconsIcon icon={row.ok ? Tick02Icon : AlertCircleIcon} strokeWidth={1.75} aria-hidden className={`size-4 shrink-0 ${row.ok ? "text-success" : "text-muted-foreground"}`} />
      <span className="min-w-0 flex-1 text-foreground">{row.label}</span>
      <span className="shrink-0 text-xs text-muted-foreground tabular-nums">{row.detail}</span>
    </li>
  );
}

/** "Request changes" and "Approve", for who says yes to a design. The words that go with the first are a comment, and the task goes back to in progress. */
export function DesignAnswer({
  taskId,
  workspaceId,
  onChange,
  onApprove,
  busy,
}: {
  taskId: string;
  workspaceId: string;
  onChange: (input: UpdateTaskInput) => Promise<boolean>;
  onApprove: () => void;
  /** An answer is on its way. */
  busy: boolean;
}) {
  const comment = useAddComment(workspaceId, taskId);
  const [asking, setAsking] = useState(false);
  const [note, setNote] = useState("");
  const [sending, setSending] = useState(false);
  /** The words that are a comment already, when only the status didn't go. */
  const said = useRef<string | null>(null);

  const requestChanges = async () => {
    if (sending) return;
    setSending(true);
    try {
      const words = changesComment(note);
      // The words first: once the task isn't in review anymore, this box is gone.
      if (said.current !== words) await comment.mutateAsync(words);
      said.current = words;
      if (await onChange({ status: "in_progress" })) toast.success(`Changes requested on ${taskId}`);
    } catch {
      // The comment says what went wrong, and the words stay.
    } finally {
      setSending(false);
    }
  };

  return (
    <div className="flex shrink-0 flex-wrap items-center gap-2">
      <Popover open={asking} onOpenChange={setAsking}>
        <PopoverTrigger
          render={
            <Button size="page" variant="outline" shortcut="shift+mod+enter" disabled={busy || sending}>
              Request changes
            </Button>
          }
        />
        <PopoverContent align="end" className="w-80 max-w-[calc(100vw-32px)] gap-2 p-3" data-shortcut-scope="">
          <Textarea
            autoFocus
            value={note}
            onChange={(event) => setNote(event.target.value)}
            placeholder="What should change?"
            aria-label="What should change?"
            rows={3}
            maxLength={2000}
            className="text-sm"
          />
          <div className="flex justify-end gap-2">
            <Button variant="ghost" size="sm" onClick={() => setAsking(false)}>
              Cancel
            </Button>
            <Button size="sm" shortcut="mod+enter" loading={sending} onClick={() => void requestChanges()}>
              Request changes
            </Button>
          </div>
        </PopoverContent>
      </Popover>
      <Button size="page" shortcut="mod+enter" loading={busy} disabled={sending} onClick={onApprove}>
        Approve
      </Button>
    </div>
  );
}
