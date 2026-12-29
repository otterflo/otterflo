import { useQueryClient } from "@tanstack/react-query";
import { useEffect, useMemo, useState, useSyncExternalStore } from "react";
import { fileTextQuery } from "@/features/files/content";
import { filesStore } from "@/features/files/files-store";
import { personColor } from "@/lib/live/colors";
import type { PageBody } from "@/lib/live/protocol";
import { useWorkspaceStorage } from "@/lib/storage/workspace-storage";
import { getNode } from "@/lib/tree/tree-state";
import { useLiveSession, useLiveStatus, usePresence } from "./hooks";
import { leaveBehind } from "./left-behind";
import type { PageRoom, PageRoomSnapshot } from "./page-room";

/*
 * A page's room for the file editor (contracts/live.md, "The web app"): versions first. The file
 * opens on versions as it always has; the room joins in the background, and the page goes live
 * once the room is ready and nothing waits to be saved as a version. Live off, unreachable or a
 * room refused: no room, and nothing changes.
 */

export interface LivePage {
  room: PageRoom;
  snapshot: PageRoomSnapshot;
}

export function useLivePage(options: { nodeId: string; body: PageBody; enabled: boolean }): LivePage | null {
  const { nodeId, body, enabled } = options;
  const session = useLiveSession();
  const status = useLiveStatus();
  const storage = useWorkspaceStorage();
  const queryClient = useQueryClient();
  const presence = usePresence();
  const [room, setRoom] = useState<PageRoom | null>(null);

  // A room only while live answers: with live off or failed, the page stays on versions.
  const canJoin = enabled && Boolean(session && storage) && status !== "off" && status !== "failed" && status !== "stopped";

  useEffect(() => {
    if (!canJoin || !session || !storage) return;
    const workspaceId = session.workspaceId;
    let next: PageRoom | null = null;
    let canceled = false;
    // Yjs and the editor's schema load with the first page that joins a room.
    void import("./page-room-factory").then(({ createPageRoom }) => {
      if (canceled) return;
      next = createPageRoom({
        client: session.client,
        node: nodeId,
        body,
        loadText: async (version) => (await queryClient.fetchQuery(fileTextQuery(storage.storage, workspaceId, nodeId, version))).text,
        latestVersion: () => getNode(storage.tree.getState(), nodeId)?.version ?? null,
        // Edits the room never got stay as the file's draft, saved as a version like any other.
        onLeftover: (text, baseVersion) => {
          if (!getNode(storage.tree.getState(), nodeId)) return leaveBehind(nodeId, { text, baseVersion });
          const files = filesStore(workspaceId);
          if (!files.getSnapshot().drafts[nodeId]) files.setDraft(nodeId, { text, baseVersion });
        },
      });
      setRoom(next);
    });
    return () => {
      canceled = true;
      setRoom(null);
      next?.dispose({ gone: !getNode(storage.tree.getState(), nodeId) });
    };
  }, [canJoin, session, storage, nodeId, body, queryClient]);

  // Who this tab is, for carets and awareness: the server's color for the person.
  const me = presence.people.find((person) => person.isMe) ?? null;
  const color = personColor(me?.color ?? 0);
  useEffect(() => {
    if (!room || !session) return;
    room.setUser({ userId: session.me.userId, name: session.me.name, color, session: presence.session });
  }, [room, session, color, presence.session]);

  const noSubscribe = useMemo(() => () => () => {}, []);
  const snapshot = useSyncExternalStore(room?.subscribe ?? noSubscribe, () => room?.getSnapshot() ?? null);

  // Written without a connection, the words are only here: ask before the page goes away with them.
  const unsaved = snapshot?.unsaved ?? false;
  useEffect(() => {
    if (!room || !unsaved) return;
    const onBeforeUnload = (event: BeforeUnloadEvent) => {
      if (room.holdsUnsent()) event.preventDefault();
    };
    window.addEventListener("beforeunload", onBeforeUnload);
    return () => window.removeEventListener("beforeunload", onBeforeUnload);
  }, [room, unsaved]);

  if (!room || !snapshot) return null;
  return { room, snapshot };
}

/** Whether the page shows the live document: ready, or offline with its edits in hand. */
export function isLive(snapshot: PageRoomSnapshot | null | undefined): boolean {
  return snapshot?.phase === "ready" || snapshot?.phase === "offline";
}

/** Between documents (a fresh join after another generation): a skeleton, not the versions editor. */
export function isResyncing(snapshot: PageRoomSnapshot | null | undefined): boolean {
  return snapshot?.phase === "joining" || snapshot?.phase === "syncing" || snapshot?.phase === "waiting" || snapshot?.phase === "seeding";
}

/**
 * Which editor a page shows (versions first): versions until the room is ready and nothing waits
 * to be saved as a version; then live, and live it stays while the room lasts, with a skeleton
 * while a fresh document syncs; versions again once the room goes.
 */
export function pageMode(input: {
  wasLive: boolean;
  snapshot: PageRoomSnapshot | null;
  /** A versions draft, a save on its way or a conflict waiting: switch later. */
  versionsBusy: boolean;
}): "versions" | "live" | "resync" {
  const { wasLive, snapshot, versionsBusy } = input;
  if (!snapshot || snapshot.phase === "closed") return "versions";
  if (isLive(snapshot)) return wasLive || !versionsBusy ? "live" : "versions";
  if (wasLive && isResyncing(snapshot)) return "resync";
  return "versions";
}
