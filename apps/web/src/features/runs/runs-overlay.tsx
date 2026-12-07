import { useNavigate, useParams } from "@tanstack/react-router";
import { useEffect, useMemo, useRef } from "react";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@otterflo/ui/components/alert-dialog";
import { toast } from "@otterflo/ui/components/sonner";
import { useActiveWorkspace } from "@/lib/api/use-workspace";
import { idFromSlug } from "@/lib/links";
import { inlinePlainText } from "@/lib/markdown/inline";
import { chatsApi } from "@/features/chats/api";
import { emptyRunState, withRun } from "@/features/chats/run-state";
import { useRunsStore } from "@/features/chats/use-runs";
import { displayNameAt } from "@/features/files/display-name";
import { entryTitle } from "./running";
import { notifiesSystem, RunEndWatcher, toastsHere, type RunEndNotice } from "./run-end";
import { RunEndToast, setRunEndToastActions, setWaitingFiles } from "./run-end-toast";
import { rememberRunName } from "./run-names";
import { openRunSheet } from "./run-sheet-store";
import { RunSheetOverlay } from "./run-sheet";
import { answerRewindAsk, useRewindAsk } from "./review-actions";
import type { ReviewFile } from "./to-review";
import { useReviewActions, useToReview } from "./use-review";
import { useRunning } from "./use-running";

/*
 * What every signed-in screen keeps for runs (shell/registry.ts, `slots.overlays`): the run sheet,
 * Rewind all's one question before it deletes files an agent made, and the notices when a run the
 * person started ends.
 */
export function RunsOverlay() {
  return (
    <>
      <RunSheetOverlay />
      <RewindAskDialog />
      <RunEndNotices />
    </>
  );
}

/** Rewind all asks once when it would delete files the agent made, and names them. */
function RewindAskDialog() {
  const ask = useRewindAsk();
  const created = ask?.created ?? [];
  return (
    <AlertDialog open={ask !== null} onOpenChange={(open) => (open ? undefined : answerRewindAsk(false))}>
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>{ask && ask.files > 1 ? `Rewind ${ask.files} files?` : "Rewind the file?"}</AlertDialogTitle>
          <AlertDialogDescription>
            {created.length === 1 ? "The agent made this file, so rewinding deletes it:" : `The agent made these ${created.length} files, so rewinding deletes them:`}
          </AlertDialogDescription>
        </AlertDialogHeader>
        <ul className="flex max-h-40 flex-col gap-1 overflow-y-auto rounded-md border border-border px-3 py-2 text-sm">
          {created.map((file) => (
            <li key={file.nodeId} className="truncate" title={file.path}>
              {displayNameAt(file.name, file.path)}
            </li>
          ))}
        </ul>
        {ask && ask.files > created.length ? (
          <p className="text-xs text-muted-foreground">The other files go back to their versions from before the agent's changes.</p>
        ) : null}
        <AlertDialogFooter>
          <AlertDialogCancel>Cancel</AlertDialogCancel>
          <AlertDialogAction variant="destructive" shortcut="mod+backspace" onClick={() => answerRewindAsk(true)}>
            Rewind
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}

/** Tells the person when a run they started ends: a toast, and a system notification while the page is in the background. */
function RunEndNotices() {
  const { me } = useActiveWorkspace();
  const store = useRunsStore();
  const running = useRunning();
  const review = useToReview();
  const actions = useReviewActions();
  const navigate = useNavigate();
  const params = useParams({ strict: false }) as { chat?: string; taskId?: string };
  const open = useRef({ chatId: null as string | null, taskId: null as string | null });
  open.current = { chatId: idFromSlug(params.chat), taskId: params.taskId ?? null };
  const watcher = useMemo(() => new RunEndWatcher(me.user.id), [me.user.id]);
  const told = useRef(new Set<string>());

  // What the toasts' buttons do, and which files of each told run still wait.
  useEffect(() => {
    setRunEndToastActions({
      open: (notice) => openRunSheet({ runId: notice.runId, title: notice.runTitle, ...(notice.path ? { path: notice.path } : {}) }),
      keepAll: (files) => actions.keepAll(files),
      rewindAll: (files) => void actions.rewindAll(files),
      go: (path) => void navigate({ href: path }),
    });
  }, [actions, navigate]);
  useEffect(() => () => setRunEndToastActions(null), []);
  useEffect(() => {
    const waiting = new Map<string, readonly ReviewFile[]>();
    for (const runId of told.current) waiting.set(runId, review.ofRun(runId));
    setWaitingFiles(waiting);
  }, [review]);

  const tell = (notice: RunEndNotice | null) => {
    if (!notice) return;
    told.current.add(notice.runId);
    setWaitingFiles(new Map([...told.current].map((runId) => [runId, review.ofRun(runId)])));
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
        const shown = new Notification(notice.title, { body: inlinePlainText(notice.reason ?? ""), tag: `run-end:${notice.runId}` });
        shown.onclick = () => {
          window.focus();
          openRunSheet({ runId: notice.runId, title: notice.runTitle, ...(notice.path ? { path: notice.path } : {}) });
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
      rememberRunName(entry.id, { title, kind: entry.kind });
      watcher.watch([
        {
          runId: entry.id,
          kind: entry.kind,
          title,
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
