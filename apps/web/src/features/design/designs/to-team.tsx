import { useQueryClient } from "@tanstack/react-query";
import { useMemo, useRef, useState, type ReactNode } from "react";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@otterflo/ui/components/alert-dialog";
import { DropdownMenuItem } from "@otterflo/ui/components/dropdown-menu";
import { toast } from "@otterflo/ui/components/sonner";
import { CUT, showCutText } from "@otterflo/ui/lib/cut-text";
import { TeamFolderSquare } from "@/features/files/file-icon";
import { peopleLosingShare, sharedByMeQuery, type SharedByMe } from "@/features/files/shares";
import { useFileActions } from "@/features/files/use-file-actions";
import { useCanWrite } from "@/features/files/use-teams";
import { useOwnTeams } from "@/features/side-panel/team-filter";
import type { Team } from "@/lib/api/types";
import { useActiveWorkspace } from "@/lib/api/use-workspace";
import { failureText } from "@/lib/http/failure-text";
import { useTreeState } from "@/lib/storage/workspace-storage";
import { ancestorsOf, type TreeState } from "@/lib/tree/tree-state";

/*
 * A design of the person's own, out of Private and into a team folder: its team finds it there, and an
 * agent can change it (../agents-can.ts).
 */

/** The team folders this person can add something to, General first. */
export function useWritableTeams(): readonly Team[] {
  const teams = useOwnTeams().data;
  const canWrite = useCanWrite();
  return useMemo(() => (teams ?? []).filter((team) => canWrite(team.rootId)), [teams, canWrite]);
}

/** For the menu a team is picked in: whether the keyboard goes back to its button. The question can be there before the menu is gone, and then it has it. */
export const givesKeyboardBack = () => document.activeElement?.closest("[role=alertdialog]") == null;

/** The team folders in a menu. */
export function TeamItems({ teams, onPick }: { teams: readonly Team[]; onPick: (team: Team) => void }) {
  return teams.map((team) => (
    <DropdownMenuItem key={team.id} onClick={() => onPick(team)} onPointerEnter={showCutText}>
      <TeamFolderSquare team={team} size={16} />
      <span {...CUT} className="min-w-0 truncate">
        {team.name}
      </span>
    </DropdownMenuItem>
  ));
}

type Moving = { id: string; name: string };

/** With how many people it is shared: by itself, by something in it, or by a folder it lies in. A team folder has none of that. */
export function countLosingShare(state: TreeState, designId: string, shares: readonly SharedByMe[]): number {
  const around = new Set(ancestorsOf(state, designId).map(({ id }) => id));
  return peopleLosingShare(shares, (itemId) => itemId === designId || around.has(itemId) || ancestorsOf(state, itemId).some(({ id }) => id === designId)).length;
}

/** Moves it. When that ends sharing it with people it asks first, as Home's tree does when it is dragged there. `question` goes anywhere on the page. */
export function useMoveToTeam(): { move: (design: Moving, team: Team) => void; question: ReactNode } {
  const { workspace } = useActiveWorkspace();
  const state = useTreeState();
  const actions = useFileActions();
  const queryClient = useQueryClient();
  const [asking, setAsking] = useState<{ design: Moving; team: Team; people: number } | null>(null);
  // While it closes, it goes on saying what it was about.
  const last = useRef(asking);
  if (asking) last.current = asking;

  const go = async (design: Moving, team: Team) => {
    if (await actions.move(design.id, team.rootId)) toast.success(`Moved to ${team.name}`);
  };
  const move = async (design: Moving, team: Team) => {
    try {
      const people = countLosingShare(state, design.id, await queryClient.fetchQuery(sharedByMeQuery(workspace.id)));
      if (people > 0) return setAsking({ design, team, people });
    } catch (error) {
      toast.error(`Couldn't move “${design.name}”`, { description: failureText(error, "Try again.") });
      return;
    }
    await go(design, team);
  };

  const { design, team, people } = last.current ?? { people: 0 };
  return {
    move: (each, to) => void move(each, to),
    question: (
      <AlertDialog open={asking !== null} onOpenChange={(open) => !open && setAsking(null)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>
              Move “{design?.name}” into {team?.name}?
            </AlertDialogTitle>
            <AlertDialogDescription>
              This ends sharing with {people === 1 ? "1 person" : `${people} people`}. They'll get access only if they're in {team?.name}.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <AlertDialogAction
              onClick={() => {
                setAsking(null);
                if (design && team) void go(design, team);
              }}
            >
              Move
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    ),
  };
}
