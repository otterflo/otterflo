import { Button } from "@otterflo/ui/components/button";
import { DropdownMenu, DropdownMenuContent, DropdownMenuTrigger } from "@otterflo/ui/components/dropdown-menu";
import { EmptyState } from "@otterflo/ui/components/empty-state";
import { useLayoutEffect, useRef } from "react";
import { useTreeState } from "@/lib/storage/workspace-storage";
import type { AskedDesign } from "./about-design";
import { whyAgentsCant } from "./agents-can";
import { giveKeyboardBack } from "./canvas/keyboard";
import { givesKeyboardBack, TeamItems, useMoveToTeam, useWritableTeams } from "./designs/to-team";

/**
 * On the canvas of a design with no artboards. Where an agent couldn't draw on it, it says so, with the way
 * out for one of the person's own. The canvas under it stays open to a first artboard drawn by hand.
 */
export function EmptyDesign({ design, canEdit, onNewArtboard }: { design: AskedDesign; canEdit: boolean; onNewArtboard: () => void }) {
  const whyNot = whyAgentsCant(useTreeState(), design.rootId);
  const teams = useWritableTeams();
  const { move, question } = useMoveToTeam();

  // Moved, the button that had the keyboard is gone: it goes on in the design.
  const place = useRef<HTMLDivElement>(null);
  const was = useRef(design.rootId);
  useLayoutEffect(() => {
    if (was.current !== design.rootId && document.activeElement === document.body) giveKeyboardBack(place.current);
    was.current = design.rootId;
  }, [design.rootId]);

  return (
    <div ref={place} className="pointer-events-none absolute inset-0 flex">
      <EmptyState
        title="No artboards yet"
        note={
          canEdit && whyNot ? (
            <>
              {whyNot.reason}
              {whyNot.isOwn && teams.length > 0 ? (
                <>
                  {" "}
                  <DropdownMenu>
                    <DropdownMenuTrigger
                      render={
                        <button type="button" className="pointer-events-auto rounded-xs whitespace-nowrap text-link outline-none hover:underline focus-visible:underline aria-expanded:underline">
                          Move to a team folder…
                        </button>
                      }
                    />
                    <DropdownMenuContent align="center" className="max-h-[min(22rem,var(--available-height))] w-56" finalFocus={givesKeyboardBack}>
                      <TeamItems teams={teams} onPick={(team) => move(design, team)} />
                    </DropdownMenuContent>
                  </DropdownMenu>
                </>
              ) : null}
            </>
          ) : null
        }
        action={
          canEdit ? (
            <Button size="page" className="pointer-events-auto" onClick={onNewArtboard}>
              New artboard
            </Button>
          ) : null
        }
      />
      {question}
    </div>
  );
}
