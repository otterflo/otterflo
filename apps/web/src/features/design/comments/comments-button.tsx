import { useQuery } from "@tanstack/react-query";
import { Button } from "@otterflo/ui/components/button";
import { Tooltip, TooltipContent, TooltipTrigger } from "@otterflo/ui/components/tooltip";
import { Comment01Icon, HugeiconsIcon } from "@otterflo/ui/lib/icons";
import { useNarrowBar } from "@/features/files/editor/file-bar";
import { useActiveWorkspace } from "@/lib/api/use-workspace";
import type { DesignApi } from "../extensions";
import { commentsQuery } from "./api";
import { openCommentsLabel } from "./threads";
import { hideComments } from "./ui-state";

/**
 * "3 comments" on top of a design while some are open: it shows them, with their pins on the canvas, and
 * puts them away again. A narrow row has room for the number.
 */
export function CommentsButton({ api }: { api: Pick<DesignApi, "design" | "rightPanel" | "setRightPanel" | "tool" | "setTool"> }) {
  const { workspace } = useActiveWorkspace();
  const narrow = useNarrowBar();
  const open = useQuery(commentsQuery(workspace.id, api.design.nodeId)).data?.counts.open ?? 0;
  const shown = api.rightPanel === "comments";
  if (open === 0 && !shown) return null;
  const label = openCommentsLabel(open);
  return (
    <Tooltip>
      <TooltipTrigger
        render={
          <Button
            variant="ghost"
            aria-label={label}
            aria-pressed={shown}
            onClick={() => (shown ? hideComments(api) : api.setRightPanel("comments"))}
            className="-ml-1.5 gap-1.5 px-1.5 font-normal text-muted-foreground hover:text-foreground focus-visible:text-foreground aria-pressed:bg-selected aria-pressed:text-foreground"
          />
        }
      >
        <HugeiconsIcon icon={Comment01Icon} strokeWidth={1.75} aria-hidden className="size-[15px]" />
        {narrow ? open || null : label}
      </TooltipTrigger>
      <TooltipContent>{shown ? "Hide the comments" : narrow ? label : "Show them on the design"}</TooltipContent>
    </Tooltip>
  );
}
