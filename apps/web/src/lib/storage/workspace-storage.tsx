import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useState,
  useSyncExternalStore,
  type ReactNode,
} from "react";
import { env } from "@/env";
import { api } from "@/lib/api";
import type { ApiClient } from "@/lib/api/client";
import { emptyTree, type TreeState } from "@/lib/tree/tree-state";
import { createTreeStore, type TreeStore } from "@/lib/tree/tree-store";
import { TreeSync, type TreeSyncSnapshot } from "@/lib/tree/tree-sync";
import { createStorageClient, type StorageClient } from "./client";
import { FeedClient } from "./feed";
import { StorageTokenManager } from "./token-manager";

/** Everything the app uses to work with one workspace's files. */
export interface WorkspaceStorage {
  workspaceId: string;
  tokens: StorageTokenManager;
  storage: StorageClient;
  tree: TreeStore;
  sync: TreeSync;
  dispose(): void;
}

export function createWorkspaceStorage(
  workspaceId: string,
  deps: { api: Pick<ApiClient, "createStorageToken">; storageUrl: string } = { api, storageUrl: env.storageUrl },
): WorkspaceStorage {
  const tokens = new StorageTokenManager({
    fetchToken: () => deps.api.createStorageToken(workspaceId),
    fallbackStorageUrl: deps.storageUrl,
  });
  const storage = createStorageClient({ tokens });
  const tree = createTreeStore();
  const sync = new TreeSync({
    storage,
    store: tree,
    createFeed: (handlers) => new FeedClient({ tokens, ...handlers }),
  });
  return {
    workspaceId,
    tokens,
    storage,
    tree,
    sync,
    dispose() {
      sync.stop();
      tokens.dispose();
    },
  };
}

/** The provider below fills it; a gallery gives its own session here, with a tree and no server. */
export const WorkspaceStorageContext = createContext<WorkspaceStorage | null>(null);

/**
 * Loads the workspace's tree and follows its live feed while mounted. Switching workspaces
 * disposes the old session (its token, feed and tree) and starts a new one.
 */
export function WorkspaceStorageProvider({ workspaceId, children }: { workspaceId: string; children: ReactNode }) {
  const [session, setSession] = useState<WorkspaceStorage | null>(null);

  useEffect(() => {
    const next = createWorkspaceStorage(workspaceId);
    setSession(next);
    void next.sync.start();
    const onOnline = () => next.sync.reconnectNow();
    window.addEventListener("online", onOnline);
    return () => {
      window.removeEventListener("online", onOnline);
      next.dispose();
    };
  }, [workspaceId]);

  const current = session?.workspaceId === workspaceId ? session : null;
  return <WorkspaceStorageContext value={current}>{children}</WorkspaceStorageContext>;
}

/** The active workspace's storage session, or null while it starts. */
export function useWorkspaceStorage(): WorkspaceStorage | null {
  return useContext(WorkspaceStorageContext);
}

const noSubscribe = () => () => {};

/** The current tree; re-renders on every change. */
export function useTreeState(): TreeState {
  const session = useWorkspaceStorage();
  return useSyncExternalStore(session?.tree.subscribe ?? noSubscribe, () => session?.tree.getState() ?? emptyTree);
}

const idleSync: TreeSyncSnapshot = { status: "idle", feed: "idle", error: null };

/** Loading state of the tree and of the live feed. */
export function useTreeSyncStatus(): TreeSyncSnapshot {
  const session = useWorkspaceStorage();
  const subscribe = useCallback(
    (listener: () => void) => session?.sync.subscribe(listener) ?? (() => {}),
    [session],
  );
  return useSyncExternalStore(subscribe, () => session?.sync.snapshot ?? idleSync);
}
