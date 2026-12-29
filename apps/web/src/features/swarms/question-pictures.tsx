import { useContext } from "react";
import { CUT, showCutText } from "@otterflo/ui/lib/cut-text";
import { ActiveWorkspaceContext } from "@/lib/api/use-workspace";
import { nodeAtPath } from "@/lib/tree/tree-state";
import { useTree } from "@/features/chats/item-cards/item-resolve";
import { NodeImage } from "@/features/chats/item-cards/records/pictures";
import { FileIcon } from "@/features/files/file-icon";
import type { AskPerson } from "./types";

const baseName = (path: string) => path.slice(path.lastIndexOf("/") + 1) || path;

/**
 * The pictures an agent shows with its question, side by side, each opening its file. Somebody else in
 * the chat sees the ones they can open, and nothing in place of the others.
 */
export function QuestionPictures({ images, mine, onOpenPath }: { images: AskPerson["images"]; mine: boolean; onOpenPath?: (path: string) => void }) {
  const tree = useTree();
  const workspaceId = useContext(ActiveWorkspaceContext)?.workspace.id;
  const shown = images.map((image) => ({ ...image, node: nodeAtPath(tree, image.path) })).filter((image) => mine || image.node);
  if (shown.length === 0) return null;
  return (
    <ul aria-label="Pictures" className="grid min-w-0 grid-cols-[repeat(auto-fill,minmax(128px,1fr))] gap-2">
      {shown.map(({ path, alt, node }) => {
        const name = baseName(path);
        const mark = <FileIcon name={name} className="size-6" />;
        return (
          <li key={path} className="flex min-w-0">
            <button
              type="button"
              disabled={!node || !onOpenPath}
              onClick={() => onOpenPath?.(path)}
              onPointerEnter={showCutText}
              className="flex min-w-0 flex-1 cursor-default flex-col overflow-hidden rounded-md border border-line-raised text-left text-xs text-foreground outline-none enabled:hover:bg-accent enabled:focus-visible:border-border-focus enabled:focus-visible:bg-accent"
            >
              <span aria-hidden className="flex h-24 w-full items-center justify-center overflow-hidden bg-muted">
                {node && workspaceId ? <NodeImage node={node} workspaceId={workspaceId} fallback={mark} /> : mark}
              </span>
              <span className="flex w-full min-w-0 px-2 py-1.5">
                <span {...CUT} className="truncate">
                  {alt ?? name}
                </span>
              </span>
            </button>
          </li>
        );
      })}
    </ul>
  );
}
