import { useContext } from "react";
import { Button } from "@otterflo/ui/components/button";
import { Popover, PopoverContent, PopoverTitle, PopoverTrigger } from "@otterflo/ui/components/popover";
import { ArrowDown01Icon, HugeiconsIcon } from "@otterflo/ui/lib/icons";
import { ActiveWorkspaceContext } from "@/lib/api/use-workspace";
import { useTreeState } from "@/lib/storage/workspace-storage";
import { openingHref, openingOf, useCurrentActivity } from "@/shell/open-item";
import { openHere } from "@/features/chats/item-cards/item-card";
import { displayNameAt, fileRoleAt } from "@/features/files/display-name";
import { NodeIcon } from "@/features/files/node-icon";
import { reviewGroupLabel } from "./run-names";
import type { ReviewFile, ReviewGroup } from "./to-review";

/*
 * A file's Keep bar, when the same agent's changes wait in other files too (the same run, or the
 * same agent before runs were recorded): "Keep all 4" keeps every one of them at once, and the
 * arrow lists them, each a link to its file: a plain click opens it here, ⌘ or Ctrl or the middle
 * button in a new tab.
 */
export function KeepAllFiles({
  group,
  currentId,
  onKeepAll,
  onOpenFile,
}: {
  group: Pick<ReviewGroup, "runId" | "agent" | "files">;
  /** The file the bar is on, marked in the list. */
  currentId: string;
  onKeepAll: () => void;
  onOpenFile: (file: ReviewFile) => void;
}) {
  const count = group.files.length;
  const slug = useContext(ActiveWorkspaceContext)?.workspace.slug;
  // Each links where it opens from the activity the tab shows (shell/open-item.ts): a design's file to its design.
  const tree = useTreeState();
  const from = useCurrentActivity();
  const row = "flex h-7 items-center gap-2 rounded-md px-1.5 text-left text-sm text-foreground no-underline outline-none hover:bg-accent focus-visible:bg-accent";
  return (
    <span className="flex items-center gap-0.5">
      <Button variant="ghost" size="sm" onClick={onKeepAll}>
        Keep all {count}
      </Button>
      <Popover>
        <PopoverTrigger render={<Button variant="ghost" size="icon-sm" aria-label={`The ${count} files waiting`} />}>
          <HugeiconsIcon icon={ArrowDown01Icon} strokeWidth={1.75} />
        </PopoverTrigger>
        <PopoverContent side="top" align="end" className="w-72">
          <PopoverTitle className="truncate px-1.5 pt-0.5 pb-1 text-xs font-medium text-muted-foreground">{reviewGroupLabel(group)}</PopoverTitle>
          <div role="list" className="flex flex-col">
            {group.files.map((file) => {
              const name = displayNameAt(file.name, file.path);
              const current = file.nodeId === currentId;
              const content = (
                <>
                  <NodeIcon name={file.name} mediaType={file.node.mediaType} role={fileRoleAt(file.name, file.path)} strokeWidth={1.75} className="size-3.5 shrink-0" />
                  <span className="min-w-0 flex-1 truncate" title={file.path}>
                    {name}
                  </span>
                  {current ? <span className="shrink-0 text-xs">Open now</span> : <span aria-hidden className="size-1.5 shrink-0 rounded-full bg-agent" />}
                </>
              );
              if (current) {
                return (
                  <span key={file.nodeId} role="listitem" aria-current="true" className={`${row} text-muted-foreground hover:bg-transparent`}>
                    {content}
                  </span>
                );
              }
              return slug ? (
                <a
                  key={file.nodeId}
                  role="listitem"
                  href={openingHref(slug, openingOf(from, { kind: "node", node: file.node }, { tree }))}
                  onClick={(event) => openHere(event, () => onOpenFile(file))}
                  className={row}
                >
                  {content}
                </a>
              ) : (
                <button key={file.nodeId} type="button" role="listitem" onClick={() => onOpenFile(file)} className={row}>
                  {content}
                </button>
              );
            })}
          </div>
        </PopoverContent>
      </Popover>
    </span>
  );
}
