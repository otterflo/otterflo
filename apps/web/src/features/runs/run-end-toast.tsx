import { AgentAvatar } from "@otterflo/ui/components/agent-avatar";
import { Button } from "@otterflo/ui/components/button";
import type { RunEndNotice } from "./run-end";
import { SummaryText } from "./summary-text";

/*
 * The end-of-run toast: what happened ("Otterflo changed 3 files"), where, or the run's own words when
 * it couldn't, and "See it". Toasts draw outside the workspace's screens, so what a click does comes
 * from the overlay.
 */

export interface RunEndToastActions {
  open: (notice: RunEndNotice) => void;
  /** Opens a page of the app named in the run's words, with the router (toasts draw outside it). */
  go: (path: string) => void;
}

let actions: RunEndToastActions | null = null;

/** The overlay says what the buttons do. */
export function setRunEndToastActions(next: RunEndToastActions | null): void {
  actions = next;
}

/** The toast's body (the dev gallery and tests draw it so). */
export function RunEndToastView({
  notice,
  onOpen,
  onGo,
}: {
  notice: RunEndNotice;
  onOpen: () => void;
  /** A link in the run's words to a page of the app. */
  onGo?: (path: string) => void;
}) {
  const good = notice.outcome === "fixed" || notice.outcome === "finished";
  return (
    <div data-run-end={notice.runId} className="flex w-full min-w-0 items-start gap-2.5">
      <AgentAvatar agent={{ id: notice.agentId }} muted={!good} className="mt-px" />
      <div className="flex min-w-0 flex-1 flex-col gap-1">
        <p className="text-sm font-medium break-words text-foreground">{notice.title}</p>
        {notice.reason ? (
          <p className="line-clamp-2 text-xs break-words text-muted-foreground">
            <SummaryText text={notice.reason} go={onGo} />
          </p>
        ) : notice.where ? (
          <p dir="auto" className="truncate text-xs text-muted-foreground">
            {notice.where}
          </p>
        ) : null}
        <div className="flex items-center gap-1.5 pt-1">
          <Button variant="outline" size="sm" onClick={onOpen}>
            See it
          </Button>
        </div>
      </div>
    </div>
  );
}

/** The toast as sonner draws it. `dismiss` closes it. */
export function RunEndToast({ notice, dismiss }: { notice: RunEndNotice; dismiss: () => void }) {
  return (
    <RunEndToastView
      notice={notice}
      onOpen={() => {
        dismiss();
        actions?.open(notice);
      }}
      onGo={(path) => {
        dismiss();
        actions?.go(path);
      }}
    />
  );
}
