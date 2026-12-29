import { useMutation, useQueryClient, type UseMutationResult } from "@tanstack/react-query";
import { useActiveWorkspace } from "@/lib/api/use-workspace";
import { isApiError } from "@/lib/http/errors";
import { routineQuery, routinesApi, useStoreRoutine } from "./api";
import type { Routine, UpdateRoutineInput } from "./types";

/** Says what to send, from how the routine is at that moment. Null, or nothing in it: there is nothing to change. */
export type RoutineEdit = (now: Routine) => UpdateRoutineInput | null | Promise<UpdateRoutineInput | null>;

/** Someone changed the same words meanwhile, and the person who saves hasn't seen it. */
export class ChangedMeanwhile extends Error {}

/** How long another change may take that is on its way at the same moment. */
const OUT_OF_THE_WAY = 700;

/**
 * Changes a routine on top of how it is right then: an agent may have changed it since the page read it,
 * and nothing here takes that back by itself.
 */
export function useSaveRoutine(routineId: string): UseMutationResult<Routine, Error, RoutineEdit> {
  const { workspace } = useActiveWorkspace();
  const queryClient = useQueryClient();
  const store = useStoreRoutine(workspace.id);
  return useMutation({
    scope: { id: `routine-save:${routineId}` },
    mutationFn: async (edit) => {
      const save = async () => {
        const now = await queryClient.fetchQuery({ ...routineQuery(workspace.id, routineId), staleTime: 0 });
        const input = await edit(now);
        return input && Object.keys(input).length ? await routinesApi.update(routineId, input) : now;
      };
      try {
        return await save();
      } catch (error) {
        // Someone's change was on its way at the same moment. Once more, on top of theirs.
        if (!isApiError(error) || error.status !== 409) throw error;
        await new Promise((done) => setTimeout(done, OUT_OF_THE_WAY));
        return await save();
      }
    },
    onSuccess: store,
  });
}
