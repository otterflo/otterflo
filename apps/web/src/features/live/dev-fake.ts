import { FakeLiveServer, type LiveFilesBackend } from "@/lib/live/fake-server";
import type { WorkspaceStorage } from "@/lib/storage/workspace-storage";
import { getNode } from "@/lib/tree/tree-state";

/*
 * `VITE_LIVE=fake` (development only): a live server inside the tab, so live editing can be tried
 * before the storage service serves `/v1/live`. It speaks the contract's messages over an
 * in-memory socket; saves go to the storage service as ordinary versions, and versions from
 * elsewhere (an agent, another tab, the raw text) arrive as outside writes from the change feed.
 * Presence shows this tab only.
 */

export function createDevLiveServer(storage: WorkspaceStorage, me: { userId: string; name: string }): FakeLiveServer {
  /** Versions the room saved, so the feed's echo of them isn't an outside write. */
  const ours = new Set<string>();
  const saved = new Map<string, number>();
  const files: LiveFilesBackend = {
    name: (node) => getNode(storage.tree.getState(), node)?.name ?? null,
    latest: (node) => {
      const found = getNode(storage.tree.getState(), node);
      if (!found || found.kind !== "file") return null;
      return { version: Math.max(found.version ?? 1, saved.get(node) ?? 0), size: found.size ?? 0 };
    },
    save: (node, text, base) => {
      const version = base + 1;
      saved.set(node, version);
      ours.add(`${node}:${version}`);
      void storage.storage.saveContent(node, text, { baseVersion: base }).catch(() => {
        ours.delete(`${node}:${version}`);
        saved.delete(node);
      });
      return { version };
    },
    onOutside: (listener) =>
      storage.sync.subscribeEvents((event) => {
        if ((event.kind !== "update" && event.kind !== "restore") || event.version === null) return;
        if (ours.delete(`${event.nodeId}:${event.version}`)) return;
        listener(event.nodeId, { version: event.version, createdBy: event.by }, event.kind === "restore" ? "restore" : "update");
      }),
  };
  return new FakeLiveServer({
    authenticate: () => ({ userId: me.userId, name: me.name, workspaceId: storage.workspaceId, canRead: () => true, canWrite: () => true }),
    files,
  });
}
