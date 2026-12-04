import { Button } from "@otterflo/ui/components/button";
import { Popover, PopoverContent, PopoverTitle, PopoverTrigger } from "@otterflo/ui/components/popover";
import { ArrowDown01Icon, HugeiconsIcon } from "@otterflo/ui/lib/icons";
import { displayNameAt, fileRoleAt } from "@/features/files/display-name";
import { NodeIcon } from "@/features/files/node-icon";
import { reviewGroupLabel } from "./run-names";
import type { ReviewFile, ReviewGroup } from "./to-review";

/*
 * A file's Keep bar, when the same agent's changes wait in other files too (the same run, or the
 * same agent before runs were recorded): "Keep all 4" keeps every one of them at once, and the
 * arrow lists them, each opening its file.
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
              return (
                <button
                  key={file.nodeId}
                  type="button"
                  role="listitem"
                  aria-current={current ? "true" : undefined}
                  disabled={current}
                  onClick={() => onOpenFile(file)}
                  className="flex h-7 items-center gap-2 rounded-md px-1.5 text-left text-sm text-foreground outline-none hover:bg-accent focus-visible:bg-accent disabled:text-muted-foreground"
                >
                  <NodeIcon name={file.name} mediaType={file.node.mediaType} role={fileRoleAt(file.name, file.path)} strokeWidth={1.75} className="size-3.5 shrink-0" />
                  <span className="min-w-0 flex-1 truncate" title={file.path}>
                    {name}
                  </span>
                  {current ? <span className="shrink-0 text-xs">Open now</span> : <span aria-hidden className="size-1.5 shrink-0 rounded-full bg-agent" />}
                </button>
              );
            })}
          </div>
        </PopoverContent>
      </Popover>
    </span>
  );
}
