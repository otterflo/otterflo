import { useQuery } from "@tanstack/react-query";
import { useState, type ReactNode } from "react";
import { Button, buttonVariants } from "@otterflo/ui/components/button";
import { Sheet, SheetBody, SheetContent, SheetDescription, SheetFooter, SheetHeader, SheetTitle } from "@otterflo/ui/components/sheet";
import { toast } from "@otterflo/ui/components/sonner";
import { HalftoneSea } from "@otterflo/ui/components/halftone-sea";
import { AlertCircleIcon, HugeiconsIcon, StopIcon } from "@otterflo/ui/lib/icons";
import { cn } from "@otterflo/ui/lib/utils";
import { useActiveWorkspace } from "@/lib/api/use-workspace";
import { useTreeState } from "@/lib/storage/workspace-storage";
import { nodeAtPath } from "@/lib/tree/tree-state";
import { chatQuery } from "@/features/chats/api";
import { isRunActive, pendingApprovalFor, type RunState } from "@/features/chats/run-state";
import { RunView } from "@/features/chats/run-view";
import { useNow } from "@/features/chats/use-now";
import { useRun, useRunsStore } from "@/features/chats/use-runs";
import { SpokenAs } from "@/features/chats/working-word";
import { displayNameOfPath } from "@/features/files/display-name";
import { openHere } from "@/features/chats/item-cards/item-card";
import type { OpenItem } from "@/shell/open-item";
import { useOpenItem } from "@/shell/use-open-item";
import { runningQuery, type ActiveRunEntry, type ActiveRunKind } from "./api";
import { KeepAllButtons, RunKindIcon } from "./run-bits";
import { closeRunSheet, useRunSheet, type RunSheetTarget } from "./run-sheet-store";
import {
  costLabel,
  elapsedLabel,
  entryTitle,
  fixTitle,
  outcomeLine,
  outcomeOf,
  placeLabel,
  type RunOutcome,
  type RunningRow,
} from "./running";
import type { ReviewFile } from "./to-review";
import { useReviewActions, useToReview } from "./use-review";

/*
 * The run sheet: any one run by its id, docked at the right, from wherever it was opened. While
 * the run works: its steps and what it wrote as the chat draws them (features/chats/run-view.tsx),
 * the line saying what it does now, how long it has run, what it cost, and Stop. Once it ended:
 * how, and what it changed, with Keep all and Rewind all for the files that wait for the person,
 * or a link to the file or the chat or task it ran in.
 */

/** What the sheet shows about a run, before its body. Plain data, so each state is tested and drawn on its own. */
export interface RunSheetModel {
  kind: ActiveRunKind;
  title: string;
  /** "Otterflo · Otterflo cloud · 2 min · $0.04". */
  meta: string[];
  outcome: RunOutcome;
  /** The run's otter word while it works ("Paddling"), whom it waits for, or how it ended. The step it is on is its work line's to say. */
  line: string;
  /** What screen readers hear instead of the otter word: "Working". */
  spoken?: string;
  waiting: RunningRow["waiting"];
  /** The run's own words when it couldn't fix the file or failed. */
  reason: string | null;
}

/** The sheet's model from the run's state, the Running list's entry (when listed) and what the opener said. */
export function runSheetModel(input: {
  target: RunSheetTarget;
  state: RunState;
  entry: ActiveRunEntry | null;
  viewerId: string;
  now: number;
  chatTitle?: string | null;
}): RunSheetModel {
  const { target, state, entry, viewerId, now } = input;
  const run = state.run;
  const kind: ActiveRunKind = entry?.kind ?? (run?.routineId ? "routine" : (run?.kind ?? (target.path ? "fix" : "chat")));
  const path = target.path ?? entry?.target.path ?? run?.path ?? null;
  const title =
    (entry ? entryTitle(entry) : null) ??
    (kind === "fix" && path ? fixTitle(path) : null) ??
    target.title ??
    (run?.taskId ? run.taskId : (input.chatTitle ?? (kind === "fix" ? "Fix with agent" : "Agent run")));
  const outcome = outcomeOf(kind, state);
  const approval = state.lastSeq > 0 ? pendingApprovalFor(state, viewerId) : null;
  const waiting: RunningRow["waiting"] =
    outcome !== "working" ? null : approval ? { kind: "approval", label: approval.title } : state.lastSeq > 0 ? null : (entry?.waiting ?? null);
  // The run's work line says the step it is on (features/chats/work-line.tsx): this line doesn't repeat it.
  const agent = run?.agent.name ?? entry?.agent.name ?? null;
  const startedAt = run?.startedAt ?? entry?.startedAt ?? run?.createdAt ?? null;
  const endedAt = run?.finishedAt ? Date.parse(run.finishedAt) : now;
  const cents = state.usage?.costCents ?? run?.usage.costCents ?? null;
  const cost = costLabel(typeof cents === "number" && cents > 0 ? cents / 100 : (entry?.costUsd ?? null));
  const place = entry ? placeLabel(entry.place) : run?.location ? run.location.name : null;
  const elapsed = elapsedLabel(startedAt, outcome === "working" ? now : endedAt);
  const reason = outcome === "unfixed" || outcome === "failed" ? (state.summary ?? state.error ?? run?.summary ?? run?.error ?? null) : null;
  const line = outcomeLine(outcome, null, waiting, target.runId);
  return {
    kind,
    title,
    meta: [agent, place, elapsed || null, cost].filter((part): part is string => Boolean(part)),
    outcome,
    line: line.text,
    spoken: line.spoken,
    waiting,
    reason: reason?.trim() || null,
  };
}

/** The sheet's frame: the run's mark and title, its meta line, what it does now, then its body and footer. */
export function RunSheetPanel({ model, body, footer }: { model: RunSheetModel; body: ReactNode; footer?: ReactNode }) {
  return (
    <>
      <SheetHeader className="gap-2 pb-2">
        <div className="flex min-w-0 items-center gap-2.5">
          <RunKindIcon kind={model.kind} ended={model.outcome !== "working"} />
          <SheetTitle className="min-w-0 truncate">{model.title}</SheetTitle>
        </div>
        <SheetDescription className="truncate">{model.meta.join(" · ")}</SheetDescription>
        <OutcomeLine model={model} />
      </SheetHeader>
      <SheetBody className="gap-3 border-t border-border pt-3 pb-4">{body}</SheetBody>
      {footer ? <SheetFooter className="justify-between">{footer}</SheetFooter> : null}
    </>
  );
}

/**
 * What it does now beside the sea, which moves while the agent works and lies flat and gray once
 * it is done. A run that waits for the person keeps its sea, with amber words; a failed one says so
 * with the error's mark instead.
 */
function OutcomeLine({ model }: { model: RunSheetModel }) {
  const tone: Record<RunOutcome, string> = {
    working: model.waiting ? "text-warning font-medium" : "text-foreground",
    fixed: "text-success",
    finished: "text-success",
    unfixed: "text-muted-foreground",
    failed: "text-destructive",
    stopped: "text-muted-foreground",
  };
  return (
    <p role="status" aria-live="polite" className={cn("flex min-h-5 items-center gap-2 text-sm", tone[model.outcome])}>
      {model.outcome === "failed" ? (
        <HugeiconsIcon icon={AlertCircleIcon} strokeWidth={2} aria-hidden className="size-3.5" />
      ) : (
        <HalftoneSea state={model.outcome === "working" ? "working" : "done"} size="header" label={model.outcome === "working" ? "Working" : "Done"} />
      )}
      <span className="min-w-0 truncate">
        <SpokenAs spoken={model.spoken}>{model.line}</SpokenAs>
      </span>
    </p>
  );
}

/** The footer once the run ended: Keep all and Rewind all for its files that wait, else where to go. */
export function RunSheetReviewFooter({
  files,
  onKeepAll,
  onRewindAll,
  links,
}: {
  files: readonly Pick<ReviewFile, "name">[];
  onKeepAll: () => void;
  onRewindAll: () => void;
  links?: ReactNode;
}) {
  if (files.length === 0) return <>{links ?? <span />}</>;
  return (
    <>
      <span className="min-w-0 flex-1 truncate text-xs text-muted-foreground">
        {files.length === 1 ? `${files[0]!.name} waits for you` : `${files.length} files wait for you`}
      </span>
      <span className="flex shrink-0 items-center gap-1.5">
        <KeepAllButtons count={files.length} onKeepAll={onKeepAll} onRewindAll={onRewindAll} size="default" shortcuts />
      </span>
    </>
  );
}

/** Stop, with ⌘. as in a chat. */
export function StopRunButton({ stopping, onStop }: { stopping: boolean; onStop: () => void }) {
  return (
    <Button variant="outline" shortcut="mod+." loading={stopping} onClick={onStop}>
      <HugeiconsIcon icon={StopIcon} strokeWidth={2} data-icon="inline-start" className="size-3.5" />
      Stop
    </Button>
  );
}

/** The run sheet, for the run `openRunSheet` named. Mounted once, among the app frame's overlays. */
export function RunSheetOverlay() {
  const target = useRunSheet();
  return (
    <Sheet open={target !== null} onOpenChange={(open) => (open ? undefined : closeRunSheet())}>
      {target ? <RunSheetContent key={target.runId} target={target} /> : null}
    </Sheet>
  );
}

function RunSheetContent({ target }: { target: RunSheetTarget }) {
  const { workspace, me } = useActiveWorkspace();
  const state = useRun(target.runId);
  const store = useRunsStore();
  const opener = useOpenItem();
  const tree = useTreeState();
  const running = useQuery({ ...runningQuery(workspace.id), enabled: false });
  const entry = running.data?.find((each) => each.id === target.runId) ?? null;
  const chatId = state.run?.chatId ?? entry?.target.chatId ?? null;
  const chat = useQuery({ ...chatQuery(chatId ?? ""), enabled: Boolean(chatId) && !state.run?.taskId, staleTime: 60_000, retry: false });
  const active = isRunActive(state) || (!state.run && state.status === null);
  const now = useNow(1_000, active);
  const model = runSheetModel({ target, state, entry, viewerId: me.user.id, now, chatTitle: chat.data?.title ?? null });
  const review = useToReview();
  const actions = useReviewActions();
  const files = review.ofRun(target.runId);
  const [denyingId, setDenyingId] = useState<string | null>(null);

  const openPath = (path: string) => {
    const node = tree.loaded ? nodeAtPath(tree, path) : undefined;
    if (!node) {
      toast("That file isn't in the workspace any more.");
      return;
    }
    closeRunSheet();
    // Where it opens from the activity the tab shows (shell/open-item.ts): in Files a design stays in Files.
    opener.openNode(node.id);
  };
  const canStop = entry?.canStop ?? (state.run ? state.run.startedBy.userId === me.user.id || workspace.role !== "member" || state.run.kind === "chat" : true);
  const stop = () =>
    void store.stop(target.runId).catch((error: unknown) => toast.error("Couldn't stop the agent", { description: error instanceof Error ? error.message : undefined }));

  const path = target.path ?? entry?.target.path ?? state.run?.path ?? state.changedFiles[0] ?? null;
  const fileNode = path && tree.loaded ? nodeAtPath(tree, path) : undefined;
  // Each opens where it opens from the activity the tab shows (shell/open-item.ts).
  const opens = (item: OpenItem, label: ReactNode) => (
    <a
      href={opener.href(item)}
      onClick={(event) =>
        openHere(event, () => {
          closeRunSheet();
          opener.open(item);
        })
      }
      className={cn(buttonVariants({ variant: "outline" }))}
    >
      {label}
    </a>
  );
  const links = (
    <span className="flex items-center gap-1.5">
      {state.run?.taskId
        ? opens({ kind: "task", id: state.run.taskId }, "Open task")
        : chatId
          ? opens({ kind: "chat", chat: { id: chatId, title: chat.data?.title } }, "Open chat")
          : null}
      {fileNode && !state.run?.taskId && !chatId ? opens({ kind: "node", node: fileNode }, `Open ${displayNameOfPath(path!)}`) : null}
    </span>
  );

  return (
    <SheetContent side="right" className="data-[side=right]:w-[440px]">
      <RunSheetPanel
        model={model}
        body={
          <RunView
            runId={target.runId}
            replies={[]}
            fallbackAgent={entry ? entry.agent : null}
            workspaceId={workspace.id}
            viewerId={me.user.id}
            live
            denyingId={denyingId}
            onDenyingChange={setDenyingId}
            openPath={openPath}
          />
        }
        footer={
          model.outcome === "working" ? (
            <>
              {links}
              {canStop ? <StopRunButton stopping={state.stopping} onStop={stop} /> : null}
            </>
          ) : (
            <RunSheetReviewFooter
              files={files}
              onKeepAll={() => actions.keepAll(files)}
              onRewindAll={() => void actions.rewindAll(files)}
              links={links}
            />
          )
        }
      />
    </SheetContent>
  );
}
