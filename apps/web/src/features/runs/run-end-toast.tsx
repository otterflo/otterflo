import { useSyncExternalStore } from "react";
import { AgentTile } from "@otterflo/ui/components/agent-tile";
import { Button } from "@otterflo/ui/components/button";
import type { RunEndNotice } from "./run-end";
import { KeepAllButtons } from "./run-bits";
import { SummaryText } from "./summary-text";
import type { ReviewFile } from "./to-review";

/*
 * The end-of-run toast: what happened ("Otterflo fixed Instagram feed ad 4:5"), the run's own
 * words when it couldn't, the files it changed that wait for the person with Keep all and Rewind
 * all, and Open (the run sheet). Toasts draw outside the workspace's screens, so what the toast
 * needs live (the files still waiting, and what its buttons do) comes from the overlay through
 * the small store below.
 */

export interface RunEndToastActions {
  open: (notice: RunEndNotice) => void;
  keepAll: (files: readonly ReviewFile[]) => void;
  rewindAll: (files: readonly ReviewFile[]) => void;
  /** Opens a page of the app named in the run's words, with the router (toasts draw outside it). */
  go: (path: string) => void;
}

let actions: RunEndToastActions | null = null;
let files = new Map<string, readonly ReviewFile[]>();
const listeners = new Set<() => void>();
const NONE: readonly ReviewFile[] = Object.freeze([]);

/** The overlay says what the buttons do, and which files of each told run still wait. */
export function setRunEndToastActions(next: RunEndToastActions | null): void {
  actions = next;
}

export function setWaitingFiles(next: ReadonlyMap<string, readonly ReviewFile[]>): void {
  let changed = next.size !== files.size;
  for (const [runId, list] of next) {
    const before = files.get(runId);
    if (!before || before.length !== list.length || before.some((file, index) => file.nodeId !== list[index]?.nodeId || file.version !== list[index]?.version)) changed = true;
  }
  if (!changed) return;
  files = new Map(next);
  for (const listener of listeners) listener();
}

function useWaitingFiles(runId: string): readonly ReviewFile[] {
  return useSyncExternalStore(
    (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    () => files.get(runId) ?? NONE,
    () => NONE,
  );
}

/** The toast's body, with the files given (the dev gallery and tests draw it so). */
export function RunEndToastView({
  notice,
  waiting,
  onOpen,
  onKeepAll,
  onRewindAll,
  onGo,
}: {
  notice: RunEndNotice;
  waiting: readonly Pick<ReviewFile, "name">[];
  onOpen: () => void;
  onKeepAll: () => void;
  onRewindAll: () => void;
  /** A link in the run's words to a page of the app. */
  onGo?: (path: string) => void;
}) {
  const good = notice.outcome === "fixed" || notice.outcome === "finished";
  return (
    <div data-run-end={notice.runId} className="flex w-full min-w-0 items-start gap-2.5">
      <AgentTile size="sm" variant={good ? "default" : "muted"} className="mt-px" />
      <div className="flex min-w-0 flex-1 flex-col gap-1">
        <p className="text-sm font-medium text-foreground">{notice.title}</p>
        {notice.reason ? (
          <p className="line-clamp-2 text-xs break-words text-muted-foreground">
            <SummaryText text={notice.reason} go={onGo} />
          </p>
        ) : null}
        {waiting.length > 0 ? (
          <p className="truncate text-xs text-muted-foreground">
            {waiting.length === 1 ? `${waiting[0]!.name} waits for your Keep` : `${waiting.length} files wait for your Keep`}
          </p>
        ) : null}
        <div className="flex items-center gap-1.5 pt-1">
          {waiting.length > 0 ? <KeepAllButtons count={waiting.length} onKeepAll={onKeepAll} onRewindAll={onRewindAll} /> : null}
          <Button variant="outline" size="sm" onClick={onOpen}>
            Open
          </Button>
        </div>
      </div>
    </div>
  );
}

/** The toast as sonner draws it: the files that still wait, live. `dismiss` closes it. */
export function RunEndToast({ notice, dismiss }: { notice: RunEndNotice; dismiss: () => void }) {
  const waiting = useWaitingFiles(notice.runId);
  return (
    <RunEndToastView
      notice={notice}
      waiting={waiting}
      onOpen={() => {
        dismiss();
        actions?.open(notice);
      }}
      onKeepAll={() => {
        dismiss();
        actions?.keepAll(waiting);
      }}
      onRewindAll={() => {
        dismiss();
        actions?.rewindAll(waiting);
      }}
      onGo={(path) => {
        dismiss();
        actions?.go(path);
      }}
    />
  );
}
