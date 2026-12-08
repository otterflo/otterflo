import { AlertCircleIcon, ArrowReloadHorizontalIcon, CloudOffIcon } from "@otterflo/ui/lib/icons";
import { useTreeSyncStatus } from "@/lib/storage/workspace-storage";
import { LivePresenceStatus } from "@/features/live/presence-status";
import { useSyncActivity } from "./runtime/workspace-runtime";
import { StatusIcon } from "./status-icon";

/*
 * The status items (W04), now in the side panel's footer, left of help, or at the bottom of the
 * activity bar while the side panel is hidden (2026-12-08: there's no status bar). Each is a
 * small icon with its words in the tooltip, and renders nothing when it has nothing to say: all
 * files synced shows nothing at all.
 */

function plural(count: number, one: string, many: string): string {
  return `${count} ${count === 1 ? one : many}`;
}

/** What file sync has to say, or null while every file is synced. */
export type SyncState =
  | { kind: "failed"; count: number }
  | { kind: "syncing"; count: number }
  | { kind: "unreachable" }
  | { kind: "loading" }
  | { kind: "offline" }
  | null;

/** The sync state from the tree's status and the writes in flight; null is all synced. */
export function syncState(
  tree: { status: string; feed?: string },
  sync: { failed: readonly unknown[]; running: number },
): SyncState {
  if (sync.failed.length > 0) return { kind: "failed", count: sync.failed.length };
  if (sync.running > 0) return { kind: "syncing", count: sync.running };
  if (tree.status === "error") return { kind: "unreachable" };
  if (tree.status === "loading" || tree.status === "idle" || tree.feed === "connecting") return { kind: "loading" };
  if (tree.feed === "reconnecting") return { kind: "offline" };
  return null;
}

/** The words for a sync state, as the tooltip says them. */
export function syncLabel(state: NonNullable<SyncState>): string {
  switch (state.kind) {
    case "failed":
      return `${plural(state.count, "file didn't sync", "files didn't sync")}. Try again`;
    case "syncing":
      return `Syncing ${plural(state.count, "file", "files")}`;
    case "unreachable":
      return "Can't reach file storage";
    case "loading":
      return "Loading files";
    case "offline":
      return "Offline, reconnecting";
  }
}

/** File sync, while it isn't all synced: syncing, loading, offline, or files that didn't sync (click: try again). */
export function SyncStatus() {
  const tree = useTreeSyncStatus();
  const sync = useSyncActivity();
  return (
    <SyncStatusView
      state={syncState(tree, sync)}
      onRetry={() => {
        for (const task of sync.failed) task.retry?.();
      }}
    />
  );
}

/** What SyncStatus draws, from its state alone, so the dev gallery and tests can draw each. */
export function SyncStatusView({ state, onRetry }: { state: SyncState; onRetry?: () => void }) {
  if (!state) return null;
  const label = syncLabel(state);
  switch (state.kind) {
    case "failed":
      return <StatusIcon icon={AlertCircleIcon} label={label} tone="destructive" onClick={onRetry} />;
    case "unreachable":
      return <StatusIcon icon={AlertCircleIcon} label={label} tone="destructive" />;
    case "offline":
      return <StatusIcon icon={CloudOffIcon} label={label} />;
    default:
      return <StatusIcon icon={ArrowReloadHorizontalIcon} label={label} spin />;
  }
}

/**
 * Who else is here (W143): everyone else in the workspace now, people and agents, as tiny faces
 * that open who's here (features/live). Nothing while you're alone or live is off.
 */
export function PresenceStatus() {
  return <LivePresenceStatus />;
}
