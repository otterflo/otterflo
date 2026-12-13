import { Button } from "@otterflo/ui/components/button";
import { Tooltip, TooltipContent, TooltipTrigger } from "@otterflo/ui/components/tooltip";
import { ArrowLeft01Icon, ArrowRight01Icon, HugeiconsIcon } from "@otterflo/ui/lib/icons";
import { AgentFace } from "@/lib/agents";
import type { AgentRef } from "@/lib/storage/types";
import type { ReviewControls } from "../file-body";
import { changeCountLabel, sizeLabel } from "./changes";

/*
 * The table's footer (First Light, "Chat + CSV"): its size at the left, "18 rows · 5 columns".
 * While an agent's changes wait, the agent's face and "3 changes" at the right, which steps to the
 * next changed cell (the arrows step either way when there are more), then Rewind and Keep, with
 * ⌘⌫ and ⌘↵ through the editor's shortcut scope. Only the person the agent worked for gets
 * Rewind and Keep; anyone else sees the marks and the count.
 */

export interface SheetReview {
  agent: AgentRef;
  /** The changes waiting: changed cells plus rows taken out. */
  count: number;
  /** Keep and Rewind, for the person the agent worked for. */
  controls?: ReviewControls | null;
}

export function SheetFooter({
  rowCount,
  columnCount,
  review,
  steps,
  onStep,
}: {
  /** Rows as the table has them, the header row included. */
  rowCount: number;
  columnCount: number;
  review?: SheetReview | null;
  /** How many changed cells there are to step through. */
  steps: number;
  onStep: (direction: 1 | -1) => void;
}) {
  const size = sizeLabel(rowCount, columnCount);
  const controls = review?.controls;
  const busy = Boolean(controls && (controls.keeping || controls.rewinding));
  return (
    <div className="@container/footer flex h-10 shrink-0 items-center gap-2.5 border-t border-border pr-2 pl-4 text-xs text-muted-foreground">
      <span className="flex min-w-0 items-center gap-2.5 whitespace-nowrap tabular-nums @max-[25rem]/footer:hidden">
        <span>{size.rows}</span>
        <span aria-hidden className="size-[3px] shrink-0 rounded-full bg-border-focus" />
        <span>{size.columns}</span>
      </span>
      <span className="flex-1" />
      {review ? (
        <div role="toolbar" aria-label="The agent's changes" className="flex shrink-0 items-center gap-1">
          <Tooltip>
            <TooltipTrigger
              render={
                <Button
                  variant="ghost"
                  size="sm"
                  disabled={steps === 0}
                  onClick={() => onStep(1)}
                  className="gap-1.5 px-1.5 font-medium text-agent-foreground tabular-nums hover:text-agent-foreground disabled:opacity-100"
                />
              }
            >
              <AgentFace agent={review.agent} size={16} />
              {changeCountLabel(review.count)}
            </TooltipTrigger>
            <TooltipContent>Go to the next change</TooltipContent>
          </Tooltip>
          {steps > 1 ? (
            <>
              <Tooltip>
                <TooltipTrigger render={<Button variant="ghost" size="icon-sm" aria-label="Previous change" onClick={() => onStep(-1)} />}>
                  <HugeiconsIcon icon={ArrowLeft01Icon} strokeWidth={1.75} />
                </TooltipTrigger>
                <TooltipContent>Previous change</TooltipContent>
              </Tooltip>
              <Tooltip>
                <TooltipTrigger render={<Button variant="ghost" size="icon-sm" aria-label="Next change" onClick={() => onStep(1)} />}>
                  <HugeiconsIcon icon={ArrowRight01Icon} strokeWidth={1.75} />
                </TooltipTrigger>
                <TooltipContent>Next change</TooltipContent>
              </Tooltip>
            </>
          ) : null}
          {controls ? (
            <>
              <span aria-hidden className="mx-1 h-4 w-px shrink-0 bg-border" />
              <Button
                variant="ghost"
                size="sm"
                shortcut="mod+backspace"
                onClick={controls.rewind}
                loading={controls.rewinding}
                disabled={busy && !controls.rewinding}
              >
                Rewind
              </Button>
              <Button size="sm" shortcut="mod+enter" onClick={controls.keep} loading={controls.keeping} disabled={busy && !controls.keeping}>
                Keep
              </Button>
            </>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}
