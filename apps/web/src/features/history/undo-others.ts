import { useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "@otterflo/ui/components/sonner";
import type { RoutineEntry } from "@/features/changes/change-entries";
import type { HistoryRepoChange } from "@/features/changes/history-answer";
import { errorText } from "@/features/chats/format";
import { runChangesQuery } from "@/features/github/changes/api";
import type { UndoAbility } from "@/features/github/changes/types";
import { versionsQuery } from "@/features/routines/api";
import { useSaveRoutine } from "@/features/routines/use-save-routine";
import { useActiveWorkspace } from "@/lib/api/use-workspace";
import type { Undoing } from "./deeds";
import { useLineTools } from "./tools";

/*
 * Undo for what isn't a file: a routine goes back by its own versions, and an agent's turn in a
 * repository by a commit that takes it out again, which is asked about first.
 */

/** Undo of what was changed about a routine. Null for someone else's, and where nothing can be sent back: a pause, a new one. */
export function useUndoRoutine(entry: RoutineEntry, canEdit: boolean): Undoing | null {
  const { me, workspace } = useActiveWorkspace();
  const { tree, changed } = useLineTools();
  const queryClient = useQueryClient();
  const save = useSaveRoutine(entry.routine.id);
  const [newest] = entry.changes;
  if (!canEdit || newest?.kind !== "changed" || !newest.before) return null;
  return {
    words: "Undo just this",
    busy: save.isPending,
    waits: null,
    run: () => {
      if (save.isPending) return;
      save.mutate(
        async (now) => {
          const { routineChanges, withoutChangeInput } = await import("@/features/routines/versions");
          const changes = routineChanges(await queryClient.fetchQuery(versionsQuery(workspace.id, now)), now, { tree: tree(), me: me.user.id });
          const change = changes.find(({ version }) => version === String(newest.version));
          const input = change ? await withoutChangeInput(change, changes, now.instruction) : null;
          if (!input) throw new Error("The same thing was changed again since. Undo that first.");
          if (Object.keys(input).length === 0) throw new Error("It was undone already.");
          return input;
        },
        {
          onSuccess: () => toast.success(`Undid it in ${entry.routine.name}`),
          onError: (error) => toast.error("Couldn't undo it", { description: errorText(error) }),
          onSettled: changed,
        },
      );
    },
  };
}

/**
 * Whether the reader can undo this turn, and how. Only the person an agent worked for can, and only a
 * turn that wasn't undone yet. Null: no, or not known yet. `isNear`: the line was on the screen, where
 * its files are read from the same answer.
 */
export function useTurnUndo(change: HistoryRepoChange | undefined, isNear: boolean): UndoAbility | null {
  const { me } = useActiveWorkspace();
  const isOwn = change !== undefined && change.runId !== null && change.turn !== null && change.undo === null && change.person.userId === me.user.id;
  const { data } = useQuery({ ...runChangesQuery(change?.runId ?? ""), enabled: isOwn && isNear, staleTime: 60_000, refetchOnMount: false, refetchOnWindowFocus: false });
  if (!isOwn) return null;
  const repo = data?.turns.find(({ turn }) => turn === change.turn)?.repos.find(({ mountId }) => mountId === change.mountId);
  return repo && !repo.undo ? repo.canUndo : null;
}
