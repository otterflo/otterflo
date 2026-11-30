import { createContext, useContext, useEffect, useMemo, useSyncExternalStore, type ReactNode } from "react";
import { useWorkspaceStorage } from "@/lib/storage/workspace-storage";
import { AgentActivityStore, type AgentActivitySnapshot } from "./agent-activity";
import { SyncActivityStore, type SyncActivitySnapshot } from "./sync-activity";

/** Live state of one workspace that several parts of the shell show. */
export interface WorkspaceRuntime {
  workspaceId: string;
  agentActivity: AgentActivityStore;
  syncActivity: SyncActivityStore;
}

const WorkspaceRuntimeContext = createContext<WorkspaceRuntime | null>(null);

/**
 * Holds the workspace's agent activity and sync state. Inside `WorkspaceStorageProvider`: it
 * follows the storage feed and marks files an agent is writing.
 */
export function WorkspaceRuntimeProvider({ workspaceId, children }: { workspaceId: string; children: ReactNode }) {
  const runtime = useMemo<WorkspaceRuntime>(
    () => ({ workspaceId, agentActivity: new AgentActivityStore(), syncActivity: new SyncActivityStore() }),
    [workspaceId],
  );
  useEffect(() => () => runtime.agentActivity.dispose(), [runtime]);

  const storage = useWorkspaceStorage();
  useEffect(() => {
    if (!storage) return;
    return storage.sync.subscribeEvents((event) => {
      if (!event.by.agent) return;
      runtime.agentActivity.report({
        agent: event.by.agent,
        userName: event.by.name,
        // Matches the write to the person's active run, which then keeps the mark until it ends.
        userId: event.by.userId,
        nodeId: event.nodeKind === "file" ? event.nodeId : undefined,
      });
    });
  }, [storage, runtime]);

  return <WorkspaceRuntimeContext value={runtime}>{children}</WorkspaceRuntimeContext>;
}

export function useWorkspaceRuntime(): WorkspaceRuntime {
  const runtime = useContext(WorkspaceRuntimeContext);
  if (!runtime) throw new Error("useWorkspaceRuntime must be used inside WorkspaceRuntimeProvider.");
  return runtime;
}

/** Agents at work now, and the files they are writing. */
export function useAgentActivity(): AgentActivitySnapshot {
  const { agentActivity } = useWorkspaceRuntime();
  return useSyncExternalStore(agentActivity.subscribe, agentActivity.getSnapshot);
}

/** Uploads, saves and rewinds in flight or failed. */
export function useSyncActivity(): SyncActivitySnapshot {
  const { syncActivity } = useWorkspaceRuntime();
  return useSyncExternalStore(syncActivity.subscribe, syncActivity.getSnapshot);
}
