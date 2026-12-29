import { useQuery } from "@tanstack/react-query";
import { useMemo } from "react";
import type { ThingChanges } from "@/features/changes/thing-history";
import { useActiveWorkspace } from "@/lib/api/use-workspace";
import { useTreeState } from "@/lib/storage/workspace-storage";
import { versionsQuery } from "./api";
import type { Routine } from "./types";
import { routineChanges, type RoutineChange } from "./versions";

/** Everything that was changed about a routine, the newest first. */
export function useRoutineChanges(routine: Routine): ThingChanges<RoutineChange> {
  const { me, workspace } = useActiveWorkspace();
  const versions = useQuery(versionsQuery(workspace.id, routine));
  const tree = useTreeState();
  const { data } = versions;
  const changes = useMemo(() => {
    // One made before changes were kept has none until its next one.
    if (!routine.changedAt) return [];
    return data ? routineChanges(data, routine, { tree, me: me.user.id }) : null;
  }, [data, routine.changedAt, routine.id, routine.name, routine.folder.teamId, tree, me.user.id]);
  return { changes, failed: versions.isError && !changes, retry: () => void versions.refetch() };
}
