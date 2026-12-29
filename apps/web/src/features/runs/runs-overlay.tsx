import { useNavigate, useParams } from "@tanstack/react-router";
import { useCallback, useEffect, useMemo, useRef } from "react";
import { toast } from "@otterflo/ui/components/sonner";
import { useActiveWorkspace } from "@/lib/api/use-workspace";
import { useWorkspaceStorage } from "@/lib/storage/workspace-storage";
import { nodeAtPath } from "@/lib/tree/tree-state";
import { useOpenItem } from "@/shell/use-open-item";
import { inlinePlainText } from "@/lib/markdown/inline";
import { chatsApi } from "@/features/chats/api";
import { useChatInView } from "@/features/chats/beside/use-chat-beside";
import { emptyRunState, withRun } from "@/features/chats/run-state";
import { useRunsStore } from "@/features/chats/use-runs";
import { entryTitle } from "./running";
import { notifiesSystem, RunEndWatcher, seeItAt, toastsHere, type RunEndNotice } from "./run-end";
import { RunEndToast, setRunEndToastActions } from "./run-end-toast";
import { openRunSheet } from "./run-sheet-store";
import { RunSheetOverlay } from "./run-sheet";
import { useRunning } from "./use-running";

/*
 * What every signed-in screen keeps for runs (shell/registry.ts, `slots.overlays`): the run sheet, and
 * the notices when a run the person started ends.
 */
export function RunsOverlay() {
  return (
    <>
      <RunSheetOverlay />
      <RunEndNotices />
    </>
  );
}

/** Tells the person when a run they started ends: a toast, and a system notification while the page is in the background. */
function RunEndNotices() {
  const { me } = useActiveWorkspace();
  const store = useRunsStore();
  const running = useRunning();
  const opener = useOpenItem();
  const tree = useWorkspaceStorage()?.tree ?? null;
  const navigate = useNavigate();
  const { taskId = null } = useParams({ strict: false }) as { taskId?: string };
  const chatId = useChatInView();
  const open = useRef({ chatId, taskId });
  open.current = { chatId, taskId };
  const watcher = useMemo(() => new RunEndWatcher(me.user.id), [me.user.id]);

  /** The chat, the task or the file, as it opens from the section the tab shows. The run sheet for what has none. */
  const see = useCallback(
    (notice: RunEndNotice) => {
      const to = seeItAt(notice);
      const file = to.to === "file" && tree ? nodeAtPath(tree.getState(), to.path) : undefined;
      if (file) return void opener.openNode(file.id);
      if (to.to === "chat") return void opener.open({ kind: "chat", chat: { id: to.chatId, title: to.title } });
      if (to.to === "task") return void opener.open({ kind: "task", id: to.taskId, title: to.title });
      openRunSheet({ runId: notice.runId, title: notice.runTitle, ...(notice.path ? { path: notice.path } : {}) });
    },
    [opener, tree],
  );

  useEffect(() => {
    setRunEndToastActions({ open: see, go: (path) => void navigate({ href: path }) });
  }, [see, navigate]);
  useEffect(() => () => setRunEndToastActions(null), []);

  const tell = (notice: RunEndNotice | null) => {
    if (!notice) return;
    if (toastsHere(notice, open.current)) {
      toast.custom((id) => <RunEndToast notice={notice} dismiss={() => toast.dismiss(id)} />, {
        id: `run-end:${notice.runId}`,
        duration: notice.changedFiles.length > 0 ? 15_000 : 8_000,
      });
    }
    const hidden = typeof document !== "undefined" && document.visibilityState === "hidden";
    const permission = typeof Notification === "undefined" ? null : Notification.permission;
    if (notifiesSystem({ hidden, permission })) {
      try {
        // A notification shows plain text: the run's words without their Markdown.
        const shown = new Notification(notice.title, { body: notice.reason ? inlinePlainText(notice.reason) : (notice.where ?? ""), tag: `run-end:${notice.runId}` });
        shown.onclick = () => {
          window.focus();
          see(notice);
          shown.close();
        };
      } catch {
        // Some browsers allow notifications only from a service worker: the toast is enough.
      }
    }
  };
  const tellRef = useRef(tell);
  tellRef.current = tell;

  // The person's runs at work, from the Running list: watched until they end.
  useEffect(() => {
    const listed = new Set<string>();
    for (const entry of running.entries) {
      listed.add(entry.id);
      const title = entryTitle(entry);
      watcher.watch([
        {
          runId: entry.id,
          kind: entry.kind,
          title,
          agentId: entry.agent.id,
          agentName: entry.agent.name,
          startedBy: entry.startedBy.userId,
          chatId: entry.target.chatId ?? null,
          taskId: entry.target.taskId ?? null,
          path: entry.target.path ?? null,
        },
      ]);
    }
    // Gone from the list without their end reaching this tab: ask each run how it ended.
    if (!running.loaded) return;
    for (const runId of watcher.missing(listed)) {
      const state = store.getRun(runId);
      if (state.ended) {
        tellRef.current(watcher.ended(runId, state));
        continue;
      }
      void chatsApi
        .getRun(runId)
        .then((run) => tellRef.current(watcher.ended(runId, withRun(emptyRunState(runId), run))))
        .catch(() => undefined);
    }
  }, [running.entries, running.loaded, watcher, store]);

  // A run's last event, here: tell it once.
  useEffect(
    () =>
      store.subscribeChanges((change) => {
        if (change.type !== "ended" || !watcher.isWatching(change.runId)) return;
        tellRef.current(watcher.ended(change.runId, store.getRun(change.runId)));
      }),
    [store, watcher],
  );
  return null;
}
