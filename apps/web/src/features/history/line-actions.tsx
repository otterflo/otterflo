import { Button } from "@otterflo/ui/components/button";
import { RowButton } from "@otterflo/ui/components/panel-row";
import { Tooltip, TooltipContent, TooltipTrigger } from "@otterflo/ui/components/tooltip";
import { UndoButton } from "@/features/changes/thing-change";
import { openRowMenu } from "@/features/side-panel/row-menu";
import type { Deeds } from "./deeds";

/** The buttons on a line. They show with the pointer or the keyboard on it, and have their room all the time. */
export function lineActions({ ask, undo }: Pick<Deeds, "ask" | "undo">, isPointed: boolean) {
  if (!ask && !undo) return undefined;
  return (
    <>
      {ask ? (
        <Button
          variant="outline"
          aria-pressed={isPointed}
          onClick={ask.run}
          className="last:mr-2 aria-pressed:bg-selected aria-pressed:hover:bg-selected-hover aria-pressed:focus-visible:bg-selected-hover"
        >
          {ask.words}
        </Button>
      ) : null}
      {undo ? (
        undo.waits ? (
          <Tooltip>
            <TooltipTrigger render={<span tabIndex={0} className="mr-2 inline-flex rounded-md outline-none focus-visible:bg-accent" />}>
              <UndoButton disabled>{undo.words}</UndoButton>
            </TooltipTrigger>
            <TooltipContent>{undo.waits}</TooltipContent>
          </Tooltip>
        ) : (
          <UndoButton aria-disabled={undo.busy || undefined} onClick={undo.run} className="last:mr-2">
            {undo.words}
          </UndoButton>
        )
      ) : null}
    </>
  );
}

/** A line's ···, which opens the list's one menu. In the page's margin where that has room for it, else over the line's time. */
export function LineMore({ title, isOpen }: { title: string; isOpen: boolean }) {
  return (
    <RowButton
      label={`More for ${title}`}
      aria-haspopup="menu"
      aria-expanded={isOpen}
      onClick={(event) => openRowMenu(event.currentTarget)}
      // Its own area reaches back to the line, so that the pointer doesn't leave the line on its way.
      className="after:-left-3 @min-[920px]/page:translate-x-[34px] pointer-coarse:translate-x-0"
    />
  );
}

/** What stands under ··· where the margin is too narrow for it. */
export const UNDER_MORE =
  "@max-[920px]/page:group-hover/row:opacity-0 @max-[920px]/page:group-has-[:focus-visible]/row:opacity-0 @max-[920px]/page:group-has-[[data-slot=row-buttons]_[aria-expanded=true]]/row:opacity-0 pointer-coarse:opacity-100!";
