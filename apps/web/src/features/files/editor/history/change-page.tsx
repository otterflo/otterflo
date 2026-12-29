import { useRef } from "react";
import { Button } from "@otterflo/ui/components/button";
import { ShortcutScope } from "@otterflo/ui/components/kbd";
import { useShortcut } from "@otterflo/ui/hooks/use-shortcut";
import { cn } from "@otterflo/ui/lib/utils";
import { isMade } from "@/features/changes/change";
import { ChangeHead, UndoButton } from "@/features/changes/thing-change";
import { useUndoChange } from "@/features/changes/undo-change";
import { useRunLeads } from "@/features/swarms/run-leads";
import { authorDevice } from "@/lib/storage/authors";
import type { TreeNode } from "@/lib/tree/tree-state";
import { useAgentActivity } from "@/shell/runtime/workspace-runtime";
import { useCanWrite } from "../../use-teams";
import { CHANGE_COLUMN, ChangeView, isWide } from "./change-view";
import { useVersionWords } from "./use-version-words";
import type { FileChange, SinceThen } from "./versions";

/**
 * A change of a file, over the file: what it was, who and when, what can be done about it, and under
 * that what it did.
 */
export function ChangePage({
  node,
  change,
  seen,
  onBack,
  onClose,
}: {
  node: TreeNode;
  change: FileChange | SinceThen;
  /** The file's newest version as this page knows it. */
  seen: number;
  /** Back to the list, where that isn't beside the page. */
  onBack?: () => void;
  onClose: () => void;
}) {
  const page = useRef<HTMLElement>(null);
  useShortcut(page, "escape", onClose);
  const { title } = useVersionWords(change, true);
  const by = change.newest.createdBy;
  const lead = useRunLeads([by.agent ? by.runId : null])(by.runId);
  const device = authorDevice(by);
  const note = [device && `on ${device}`, lead && `started by ${lead.name}`].filter(Boolean).join(", ");
  return (
    <ShortcutScope className="absolute inset-0 z-10 flex min-h-0 flex-col bg-background">
      <section ref={page} aria-label="Change" className="@container/change flex min-h-0 flex-1 flex-col">
        <div className={cn(CHANGE_COLUMN, isWide(node, change) && "max-w-none", "shrink-0")}>
          <ChangeHead change={change} title={"sinceThen" in change ? undefined : title} note={note} onBack={onBack}>
            {"sinceThen" in change ? null : <ChangeButtons node={node} change={change} seen={seen} />}
          </ChangeHead>
        </div>
        <ChangeView key={"sinceThen" in change ? `${change.key} and now` : change.key} node={node} change={change} />
      </section>
    </ShortcutScope>
  );
}

function ChangeButtons({ node, change, seen }: { node: TreeNode; change: FileChange; seen: number }) {
  const { undo, goBack, busy } = useUndoChange();
  const canWrite = useCanWrite();
  const isAtWork = useAgentActivity().nodes.has(node.id);
  if (!canWrite(node.rootId, node.id)) return null;
  // Undoing how a file came about would delete it. Its own ··· does that.
  const canUndo = !isMade(change.change);
  if (!canUndo && change.isNewest) return null;
  if (isAtWork) return <p className="text-[13px] leading-5 text-muted-foreground">An agent is still working on this</p>;
  return (
    <>
      {canUndo ? <UndoButton disabled={busy} onClick={() => void undo([change.change])} /> : null}
      {change.isNewest ? null : (
        <Button
          variant="outline"
          disabled={busy}
          onClick={() => void goBack({ nodeId: node.id, path: change.change.path, version: change.newest.version, at: change.newest.createdAt, seen })}
        >
          Go back to this version
        </Button>
      )}
    </>
  );
}
