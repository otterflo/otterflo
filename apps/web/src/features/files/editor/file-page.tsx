import { useEffect, type ReactNode } from "react";
import { ShortcutScope } from "@otterflo/ui/components/kbd";
import { Skeleton } from "@otterflo/ui/components/skeleton";
import { cn } from "@otterflo/ui/lib/utils";
import { useActiveWorkspace } from "@/lib/api/use-workspace";
import { useTreeState, useWorkspaceStorage } from "@/lib/storage/workspace-storage";
import { getNode } from "@/lib/tree/tree-state";
import { useFilesState } from "../files-store";
import { FileEditor } from "./editor-panel";
import type { TaskPageSlots } from "./task-file-body";

/*
 * A file's editor on a page outside Home's tabs: a task's page in Tasks, a project's project.md,
 * a file in a project's Files tab. It is Home's own editor (./editor-panel.tsx, FileEditor) with
 * Home's save path, so a file edits the same wherever it opens: the page editor, editing together,
 * autosave, a task file's save guard, the icon, and an agent's changes with Keep and Rewind.
 * Drafts are the workspace's (../files-store.ts): an edit waiting here shows in Home's tab too,
 * and leaving the page saves it.
 */

export interface FilePageProps {
  /** The file to edit. While the tree loads, the page shows its bar and a skeleton; then `missing` if it has no such file. */
  nodeId: string | null | undefined;
  /** The page's own header around the file's controls (icon, presence, save state, Markdown switch). Default: the file's breadcrumb. */
  bar?: (controls: ReactNode) => ReactNode;
  /** The bar's icon button; off where the page's header changes the icon itself. */
  iconButton?: boolean;
  /** What a task's page in Tasks adds around the description. */
  taskPage?: TaskPageSlots;
  /** Shown when the tree has no such file. */
  missing?: ReactNode;
  /**
   * The page is a shortcut scope around the bar and the file, as Home's editor panel is (the
   * Markdown switch's ⇧⌘M, Keep and Rewind). A page whose bar is its own header, inside its page
   * scope, passes false: the header keeps the page's keys, and only the file's body is a scope.
   */
  scoped?: boolean;
  className?: string;
}

export function FilePage({ nodeId, bar, iconButton, taskPage, missing, scoped = true, className }: FilePageProps) {
  const { workspace } = useActiveWorkspace();
  const session = useWorkspaceStorage();
  const tree = useTreeState();
  const files = useFilesState(workspace.id);
  useWarnBeforeLeaving(Object.keys(files.drafts).length > 0);
  const node = nodeId ? getNode(tree, nodeId) : undefined;

  // Under any bar of the page's own, the file's body is a scope too (FileEditor).
  const Frame = scoped ? ShortcutScope : "div";
  return (
    <Frame className={cn("relative flex min-h-0 min-w-0 flex-1 flex-col", className)}>
      {node && node.kind === "file" && session ? (
        <FileEditor
          key={node.id}
          node={node}
          storage={session.storage}
          workspaceId={workspace.id}
          files={files}
          bar={bar}
          iconButton={iconButton}
          taskPage={taskPage}
        />
      ) : (
        <>
          {bar?.(null)}
          {session && tree.loaded ? (
            (missing ?? <p className="px-7 pt-6 text-sm text-muted-foreground">That file is gone.</p>)
          ) : (
            <FilePageSkeleton />
          )}
        </>
      )}
    </Frame>
  );
}

/** Warns before the browser leaves with text that isn't saved, as Home's editor panel does. */
function useWarnBeforeLeaving(dirty: boolean) {
  useEffect(() => {
    if (!dirty) return;
    const onBeforeUnload = (event: BeforeUnloadEvent) => event.preventDefault();
    window.addEventListener("beforeunload", onBeforeUnload);
    return () => window.removeEventListener("beforeunload", onBeforeUnload);
  }, [dirty]);
}

function FilePageSkeleton() {
  return (
    <div className="mx-auto flex w-full max-w-[880px] flex-col gap-3 pt-8 pr-16 pl-18" aria-busy="true" aria-label="Loading">
      <Skeleton className="h-7 w-72 max-w-full" />
      <Skeleton className="mt-3 h-3 w-[420px] max-w-full" />
      <Skeleton className="h-3 w-[360px] max-w-full" />
      <Skeleton className="h-3 w-80 max-w-full" />
    </div>
  );
}
