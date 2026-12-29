import { useQueryClient } from "@tanstack/react-query";
import { useCallback, useEffect, useRef, useState } from "react";
import { toast } from "@otterflo/ui/components/sonner";
import { fileTextQuery } from "@/features/files/content";
import { filesStore } from "@/features/files/files-store";
import { nodeDelta, removedDelta } from "@/features/files/tree-ops";
import { useCanWrite } from "@/features/files/use-teams";
import { instructionKeys, instructionsApi, instructionVersionsQuery } from "@/features/instructions/api";
import { api } from "@/lib/api";
import { useActiveWorkspace } from "@/lib/api/use-workspace";
import { useWorkspaceStorage, type WorkspaceStorage } from "@/lib/storage/workspace-storage";
import { descendantIds, getNode, pathOf } from "@/lib/tree/tree-state";
import { useWorkspaceRuntime } from "@/shell/runtime/workspace-runtime";
import { useOpenItem } from "@/shell/use-open-item";
import { calledAt, GUIDE, type Change } from "./change";
import { goBackTo, type GoBack } from "./go-back";
import { loaded, NOTHING, undoChanges, type UndoDeps, type UndoOptions, type UndoResult } from "./undo-run";
import { fileStorage, guideStorage, type UndoStorage } from "./undo-storage";
import { REASONS, say } from "./undo-words";

export type { Change, GoBack, UndoOptions, UndoResult };

/** How long a message with a button stays. */
const READ_MS = 10_000;

/** One storage for each session, so that it asks only once what the service can do. */
const storages = new WeakMap<WorkspaceStorage, UndoStorage>();

/** Files this session saw being deleted: gone for sure, not only out of sight. */
const deletedIn = new WeakMap<WorkspaceStorage, Set<string>>();

function followDeletes(session: WorkspaceStorage): Set<string> {
  let deleted = deletedIn.get(session);
  if (!deleted) {
    const ids = new Set<string>();
    deleted = ids;
    deletedIn.set(session, ids);
    session.sync.subscribeEvents((event) => {
      if (event.kind === "delete") ids.add(event.nodeId);
      else ids.delete(event.nodeId);
    });
  }
  return deleted;
}

export interface UndoChange {
  /** Undoes changes, the newest first, and tells the person what happened. Never throws. */
  undo(changes: readonly Change[], options?: UndoOptions): Promise<UndoResult>;
  /** The whole file as it was at one moment, with a way back. True when it is like that now. Never throws. */
  goBack(to: GoBack): Promise<boolean>;
  busy: boolean;
}

/**
 * The app's one Undo. It asks when it deletes something or touches several files, says what it did
 * or why it couldn't, and offers to put it back, so a caller adds no words of its own.
 */
export function useUndoChange(): UndoChange {
  const session = useWorkspaceStorage();
  const { workspace, me } = useActiveWorkspace();
  const { agentActivity, syncActivity } = useWorkspaceRuntime();
  const queryClient = useQueryClient();
  const opener = useOpenItem();
  const canWrite = useCanWrite();
  const [count, setCount] = useState(0);

  useEffect(() => {
    if (session) followDeletes(session);
  }, [session]);

  function depsFor(files: WorkspaceStorage): UndoDeps {
    const store = filesStore(workspace.id);
    const deleted = followDeletes(files);
    const guide = guideStorage(workspace.id, () => queryClient.fetchQuery({ ...instructionVersionsQuery(workspace.id, "workspace"), staleTime: 0 }), instructionsApi.put);
    let storage = storages.get(files);
    if (!storage) {
      storage = fileStorage(files.storage, (nodeId, parentId) => api.createMoveTicket(workspace.id, { nodeId, parentId }).then(({ ticket }) => ticket));
      storages.set(files, storage);
    }
    const ofFiles = storage;
    return {
      storageOf: ({ nodeId }) => (nodeId === GUIDE ? guide : ofFiles),
      me: me.user.id,
      canWrite: (node) => node.id === GUIDE || canWrite(node.rootId, node.id),
      agentAt(nodeId) {
        const { agents, nodes } = agentActivity.getSnapshot();
        if (!nodes.has(nodeId)) return null;
        const names = new Set(agents.map(({ agent }) => agent.name));
        return names.size === 1 ? [...names][0]! : "An agent";
      },
      isUnsaved: (nodeId) => nodeId in store.getSnapshot().drafts,
      isDeleted: (nodeId) => deleted.has(nodeId),
      inside(folderId) {
        const state = files.tree.getState();
        return descendantIds(state, folderId).map((id) => ({ id, kind: getNode(state, id)?.kind ?? "file", path: pathOf(state, id) ?? "" }));
      },
      show(done) {
        const state = files.tree.getState();
        if ("removed" in done) {
          deleted.add(done.removed);
          const delta = removedDelta(state, done.removed);
          if (delta) files.tree.load(delta);
          return;
        }
        const { node, saved } = done;
        if (node.id === GUIDE) {
          void queryClient.invalidateQueries({ queryKey: instructionKeys.all(workspace.id) });
          return;
        }
        deleted.delete(node.id);
        if (saved?.text != null) {
          // The open file moves to the new version without loading it.
          queryClient.setQueryData(fileTextQuery(files.storage, workspace.id, node.id, saved.version.version).queryKey, {
            text: saved.text,
            version: saved.version.version,
            mediaType: saved.version.mediaType ?? null,
            contentHash: saved.version.contentHash,
          });
        }
        const delta = nodeDelta(state, node);
        if (delta) files.tree.load(delta);
        // Its History shows what was just done.
        if (saved && store.getSnapshot().history?.id === node.id) store.openHistory(node.id);
        void queryClient.invalidateQueries({ queryKey: ["files", workspace.id, node.id, "versions"] });
      },
      async during(kind, { id, name }, write) {
        if (id === GUIDE) return write();
        // A failure is told in our own words: the workspace's row would offer to write the same again.
        const answer = await syncActivity.track({ kind, label: name, nodeId: id }, () => write().then((value) => ({ value }), (error: unknown) => ({ error })));
        if ("error" in answer) throw answer.error;
        return answer.value;
      },
      ask: (question) => loaded(import("./undo-question")).then(({ askToUndo }) => askToUndo(question)),
      tell({ title, text, tone, action }) {
        const show = tone === "failed" ? toast.error : tone === "nothing" ? toast : toast.success;
        show(title, { description: text, ...(action ? { duration: READ_MS, action: { label: action.label, onClick: () => void action.run() } } : {}) });
      },
      seeBoth(change) {
        opener.openNode(change.nodeId);
        store.openHistory(change.nodeId, change.to ?? (change.from ?? 0) + 1, { withNow: true });
      },
      wait: (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
    };
  }

  const latest = useRef(depsFor);
  latest.current = depsFor;

  const undo = useCallback(
    async (changes: readonly Change[], options?: UndoOptions): Promise<UndoResult> => {
      if (!session) {
        // The workspace's files aren't connected yet, or can't be.
        const text = REASONS.offline.alone({ why: "offline" });
        toast.error(say.cant(false), { description: text });
        return { ...NOTHING, left: changes.map((change) => ({ change, why: "offline", text })) };
      }
      setCount((now) => now + 1);
      try {
        return await undoChanges(changes, latest.current(session), options);
      } finally {
        setCount((now) => now - 1);
      }
    },
    [session],
  );

  const goBack = useCallback(
    async (to: GoBack): Promise<boolean> => {
      if (!session) {
        toast.error(say.cantTakeBack(calledAt(to.path)), { description: REASONS.offline.alone({ why: "offline" }) });
        return false;
      }
      setCount((now) => now + 1);
      try {
        return await goBackTo(to, latest.current(session));
      } finally {
        setCount((now) => now - 1);
      }
    },
    [session],
  );

  return { undo, goBack, busy: count > 0 };
}
