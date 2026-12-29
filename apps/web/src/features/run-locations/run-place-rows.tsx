import { useQuery } from "@tanstack/react-query";
import { useMemo } from "react";
import { Badge } from "@otterflo/ui/components/badge";
import { Clock01Icon, HugeiconsIcon, RepeatIcon, Wallet01Icon } from "@otterflo/ui/lib/icons";
import { cn } from "@otterflo/ui/lib/utils";
import { useActiveWorkspace } from "@/lib/api/use-workspace";
import { lazyView } from "@/features/inbox/lazy-view";
import { defineInboxRows, runPlace, type InboxCrumb, type InboxLine, type InboxLineContext, type InboxRow, type InboxRows, type InboxRowsOptions } from "@/features/inbox/rows";
import { areLoaded, failedToLoad, refreshEvery } from "@/features/inbox/use-inbox";
import { runPlacesInboxQuery } from "./api";
import type { InboxRunPlace, RunLocationFields } from "./types";
import { runPlaceNote } from "./words";

/*
 * Runs waiting for a place (contracts/run-locations.md, "The fallback"): a `run_place` row in the
 * person's Inbox when their run waits for an away Mac or server and something else could take it now.
 * The page of one is ./run-place-view.tsx. And the run's own note in its card when it was rerouted,
 * moved, or waits: from where, why, and whether who pays changed.
 */

export interface RunPlaceRow extends InboxRow {
  card: InboxRunPlace;
}

const placeRow = (card: InboxRunPlace): RunPlaceRow => ({ key: `run_place:${card.runId}`, at: card.keptWaitingAt ?? card.waiting.since, card });

function useRunPlaceRows(options: InboxRowsOptions): InboxRows<RunPlaceRow> {
  const { workspace } = useActiveWorkspace();
  const open = useQuery({ ...runPlacesInboxQuery(workspace.id, "open"), refetchInterval: refreshEvery(options, 15_000, 60_000), retry: false });
  const all = useQuery({ ...runPlacesInboxQuery(workspace.id, "all"), enabled: options.handled !== null, refetchInterval: refreshEvery(options, 30_000, false), retry: false });
  const needsYou = useMemo(() => (open.data ?? []).map(placeRow), [open.data]);
  const handled = useMemo(() => (all.data ?? []).filter((card) => card.keptWaitingAt).map(placeRow), [all.data]);
  return { loaded: areLoaded(open), handledLoaded: areLoaded(all), needsYou, handled, failed: failedToLoad("Runs that wait for a place", open, all) };
}

/** Its task by its code, or what kind of run it is. */
const runName = ({ taskId, runKind }: InboxRunPlace): string => taskId ?? (runKind === "chat" ? "A chat" : "A task");

/** A card as a line in the side panel: "Waiting for Alex's MacBook Pro". */
export function runPlaceLine({ card }: RunPlaceRow, { handled, teamOf }: InboxLineContext): InboxLine {
  return {
    face: { agent: { id: card.agent.id } },
    title: `Waiting for ${card.waiting.for.name}`,
    from: card.agent.name,
    note: handled ? "You kept it waiting" : runName(card),
    teamId: teamOf(card),
    chatId: card.taskId ? null : card.chatId,
  };
}

function runPlaceCrumbs({ card }: RunPlaceRow): InboxCrumb[] {
  const place = runPlace(card);
  const what: InboxCrumb = { label: "Where it runs" };
  if (!place) return [{ label: card.agent.name }, what];
  const { label: _label, ...leads } = place;
  return [{ label: runName(card), icon: card.taskId ? "tasks" : "chats", leads }, what];
}

/** Run locations' row kind in the Inbox (features/inbox/row-registry.ts). */
export const runPlaceInboxRows = defineInboxRows<RunPlaceRow>({
  id: "run-places",
  useRows: useRunPlaceRows,
  line: runPlaceLine,
  crumbs: runPlaceCrumbs,
  place: ({ card }) => runPlace(card),
  View: lazyView(() => import("./run-place-view").then((module) => module.RunPlaceView)),
});

/**
 * A run's own note about its place, for the task's and the chat's run cards: rerouted ("Alex's
 * MacBook Pro is asleep, so this ran on alex-server."), moved, or waiting, with who pays when that
 * changed. Its person reads more than teammates do. Nothing for a run that is where it was sent.
 */
export function RunPlaceNoteView({
  fields,
  mine,
  workspaceName,
  agentName,
  harness,
  className,
}: {
  fields: RunLocationFields;
  mine: boolean;
  workspaceName: string;
  agentName?: string;
  harness?: string | null;
  className?: string;
}) {
  const note = runPlaceNote(fields, { mine, workspaceName, agentName, harness });
  if (!note) return null;
  return (
    <div role="status" className={cn("flex items-start gap-2.5 rounded-lg border border-line-raised bg-card px-3 py-2.5", className)}>
      {/* Amber only for the run's own person: they can send it elsewhere. A teammate has nothing to do. */}
      <span
        aria-hidden
        className={cn(
          "mt-0.5 flex size-5 shrink-0 items-center justify-center rounded-[5px]",
          note.tone === "moved" ? "bg-tint text-tint-foreground" : mine ? "bg-tag-amber text-warning" : "bg-muted text-muted-foreground",
        )}
      >
        <HugeiconsIcon icon={note.tone === "waiting" ? Clock01Icon : RepeatIcon} strokeWidth={2} className="size-3" />
      </span>
      <span className="flex min-w-0 flex-1 flex-col gap-0.5">
        <span className="text-sm text-foreground">{note.title}</span>
        {note.detail ? <span className="text-xs text-muted-foreground">{note.detail}</span> : null}
      </span>
      {note.billingChanged ? (
        <Badge variant="secondary">
          <HugeiconsIcon icon={Wallet01Icon} strokeWidth={2} aria-hidden />
          Billing changed
        </Badge>
      ) : null}
    </div>
  );
}
