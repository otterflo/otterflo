import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useRef } from "react";
import { Button } from "@otterflo/ui/components/button";
import { ShortcutScope } from "@otterflo/ui/components/kbd";
import { toast } from "@otterflo/ui/components/sonner";
import { ArrowRight01Icon, CheckmarkCircle02Icon, Clock01Icon, HugeiconsIcon, InformationCircleIcon, RepeatIcon, Wallet01Icon } from "@otterflo/ui/lib/icons";
import { cn } from "@otterflo/ui/lib/utils";
import { useActiveWorkspace } from "@/lib/api/use-workspace";
import { clockTime, isToday, timeAgo } from "@/features/chats/format";
import { defineInboxRows, type InboxNavigate, type InboxOpenItem, type InboxRowProps, type InboxRowsOptions } from "@/features/inbox/rows";
import { runLocationKeys, runPlacesInboxQuery, useKeepWaiting, useMoveRun } from "./api";
import { PlaceMark } from "./place-picker";
import type { InboxRunPlace, PlaceKind, PlaceOffer, RunLocationFields } from "./types";
import { billingHints, runPlaceNote } from "./words";

/*
 * Runs waiting for a place (contracts/run-locations.md, "The fallback"): a `run_place` card in
 * the person's Inbox when their run waits for an away Mac or server and something else could take
 * it now ("Alex's MacBook Pro is asleep. Run this in Otterflo cloud on Acme's keys?"), with Run it
 * there (Finish there, for a run that was working) and Keep waiting. And the run's own note in its
 * card when it was rerouted, moved, or waits: from where, why, and whether who pays changed.
 */

export interface RunPlaceRow {
  key: string;
  at: string;
  card: InboxRunPlace;
}

const kindOf = (where: string): PlaceKind => (where === "cloud" ? "cloud" : (where.split(":")[0] as PlaceKind));

function useRunPlaceRows(options: InboxRowsOptions) {
  const { workspace } = useActiveWorkspace();
  const open = useQuery({ ...runPlacesInboxQuery(workspace.id, "open"), refetchInterval: options.live ? 15_000 : 60_000, retry: false });
  const all = useQuery({ ...runPlacesInboxQuery(workspace.id, "all"), enabled: options.handled !== null, retry: false });
  const row = (card: InboxRunPlace): RunPlaceRow => ({ key: `run_place:${card.runId}`, at: card.keptWaitingAt ?? card.waiting.since, card });
  return {
    loaded: open.isSuccess || open.isError,
    needsYou: (open.data ?? []).map(row),
    handled: (all.data ?? []).filter((card) => card.keptWaitingAt).map(row),
  };
}

/** The run's task or chat. */
const openRun = (row: RunPlaceRow, _navigate: InboxNavigate, openItem: InboxOpenItem) => {
  if (row.card.taskId) openItem({ kind: "task", id: row.card.taskId });
  else if (row.card.chatId) openItem({ kind: "chat", chat: { id: row.card.chatId } });
};

function Mark({ card, dim }: { card: InboxRunPlace; dim?: boolean }) {
  return (
    <span className={cn("flex size-7 shrink-0 items-center justify-center", dim && "opacity-60")}>
      <PlaceMark place={{ kind: kindOf(card.waiting.for.where), state: card.waiting.reason === "asleep" ? "asleep" : "offline" }} size="lg" />
    </span>
  );
}

function Crumbs({ card }: { card: InboxRunPlace }) {
  return (
    <span className="flex min-w-0 items-center gap-1.5 text-xs text-muted-foreground">
      <span className="shrink-0">{card.agent.name}</span>
      <HugeiconsIcon icon={ArrowRight01Icon} strokeWidth={2} aria-hidden className="size-3 shrink-0" />
      <span className="truncate">{card.taskId ?? (card.runKind === "chat" ? "A chat" : "A task")}</span>
      <span aria-hidden>·</span>
      <span className="shrink-0">Waiting for {card.waiting.for.name}</span>
    </span>
  );
}

function RunPlaceRowView({ item, selected, handled, onSelect, onOpen, onAnswered }: InboxRowProps<RunPlaceRow>) {
  if (selected && !handled) return <RunPlaceCard row={item} onOpen={onOpen} onAnswered={onAnswered} />;
  return (
    <div
      role="listitem"
      data-inbox-key={item.key}
      aria-selected={selected}
      tabIndex={-1}
      onClick={onSelect}
      onDoubleClick={onOpen}
      className={cn("flex h-13.5 shrink-0 cursor-default items-center gap-3 border-b border-border px-4 outline-none", selected ? "bg-muted" : "hover:bg-muted/60")}
    >
      <Mark card={item.card} dim={handled} />
      <div className="flex min-w-0 flex-1 flex-col gap-0.75">
        <span className={cn("truncate text-sm", handled ? "font-medium text-muted-foreground" : "font-semibold text-foreground")}>{item.card.message}</span>
        <Crumbs card={item.card} />
      </div>
      <span className="flex w-28 shrink-0 justify-end">
        {handled ? (
          <span className="flex items-center gap-1.25 text-xs text-foreground">
            <HugeiconsIcon icon={CheckmarkCircle02Icon} strokeWidth={2} aria-hidden className="size-3.5 text-muted-foreground" />
            Kept waiting
          </span>
        ) : (
          <span className="flex h-4.5 items-center rounded-sm bg-warning/15 px-1.5 text-2xs font-medium text-warning">Waiting</span>
        )}
      </span>
      <span className="w-16 shrink-0 text-right text-xs text-muted-foreground">{handled && isToday(item.at) ? clockTime(item.at) : timeAgo(item.at)}</span>
    </div>
  );
}

/** An offer: who pays there, in words. */
function offerWords(offer: PlaceOffer, workspaceName: string) {
  return billingHints({ kind: kindOf(offer.where), billing: offer.billing }, { workspaceName });
}

/** The selected card, open: what waits, what could take it now and who pays there, Run it there (⌘↵) and Keep waiting. */
function RunPlaceCard({ row, onOpen, onAnswered }: { row: RunPlaceRow; onOpen: () => void; onAnswered: () => void }) {
  const { workspace } = useActiveWorkspace();
  const queryClient = useQueryClient();
  const ref = useRef<HTMLDivElement>(null);
  const move = useMoveRun(workspace.id);
  const keep = useKeepWaiting(workspace.id);
  const { card } = row;
  useEffect(() => {
    const active = document.activeElement;
    if (!active || active === document.body) ref.current?.focus({ preventScroll: true });
  }, []);
  const settled = () => void queryClient.invalidateQueries({ queryKey: runLocationKeys.all(workspace.id) });
  const runThere = (offer: PlaceOffer) =>
    move.mutate(
      { runId: card.runId, where: offer.where },
      {
        onSuccess: () => {
          toast.success(card.working ? `Finishing on ${offer.name}` : `Running on ${offer.name}`);
          onAnswered();
        },
        onError: (error) => toast.error("Couldn't move the run", { description: error instanceof Error ? error.message : undefined }),
        onSettled: settled,
      },
    );
  const keepWaiting = () =>
    keep.mutate(card.runId, {
      onSuccess: () => onAnswered(),
      onError: (error) => toast.error("Couldn't keep it waiting", { description: error instanceof Error ? error.message : undefined }),
      onSettled: settled,
    });
  const busy = move.isPending || keep.isPending;
  const [first, ...rest] = card.waiting.offers;
  const verb = card.working ? "Finish there" : "Run it there";

  return (
    <ShortcutScope ref={ref} role="listitem" data-inbox-key={row.key} aria-selected className="flex shrink-0 items-start gap-3 border-b border-border bg-muted px-4 pt-3 pb-3.5">
      <Mark card={card} />
      <div className="flex min-w-0 flex-1 flex-col gap-2.5">
        <div className="flex flex-col gap-0.75">
          <div className="flex h-4.5 items-center gap-2">
            <span className="truncate text-sm font-semibold text-foreground">{card.message}</span>
            <span className="flex-1" />
            <span className="shrink-0 text-xs text-muted-foreground">{timeAgo(card.waiting.since)}</span>
          </div>
          <Crumbs card={card} />
        </div>
        {card.waiting.offers.length ? (
          <ul aria-label="Where it could run now" className="flex flex-col rounded-md border border-border bg-background">
            {card.waiting.offers.map((offer) => {
              const words = offerWords(offer, workspace.name);
              return (
                <li key={offer.where} className="flex h-10 min-w-0 items-center gap-2.5 border-b border-border px-3 last:border-b-0">
                  <PlaceMark place={{ kind: kindOf(offer.where), state: "ready" }} />
                  <span className="min-w-0 flex-1 truncate text-sm">{offer.name}</span>
                  <span className={cn("flex shrink-0 items-center gap-1.5 text-xs", offer.costs ? "text-warning" : "text-muted-foreground")}>
                    {offer.costs ? <HugeiconsIcon icon={Wallet01Icon} strokeWidth={1.75} aria-hidden className="size-3.5" /> : null}
                    {words.model} · {words.compute}
                  </span>
                  {offer !== first ? (
                    <Button size="sm" variant="outline" disabled={busy} onClick={() => runThere(offer)}>
                      {verb}
                    </Button>
                  ) : null}
                </li>
              );
            })}
          </ul>
        ) : null}
        <div className="flex items-center gap-2">
          <span className="flex min-w-0 flex-1 items-center gap-1.5 text-xs text-muted-foreground">
            <HugeiconsIcon icon={InformationCircleIcon} strokeWidth={1.75} aria-hidden className="size-3.5 shrink-0" />
            <span className="truncate">{card.working ? "Changes made there after it went away aren't on the new place yet." : "It starts on its own place when that comes back."}</span>
          </span>
          <Button variant="ghost" shortcut="o" onClick={onOpen} disabled={busy}>
            Open
          </Button>
          <Button variant="outline" loading={keep.isPending} disabled={busy} onClick={keepWaiting}>
            Keep waiting
          </Button>
          {first ? (
            <Button shortcut="mod+enter" loading={move.isPending} disabled={busy} onClick={() => runThere(first)}>
              {verb}
            </Button>
          ) : null}
        </div>
        {rest.length ? <span className="sr-only">{rest.length} more places could take it.</span> : null}
      </div>
    </ShortcutScope>
  );
}

/** Run locations' row kind in the Inbox (features/inbox/row-registry.ts). */
export const runPlaceInboxRows = defineInboxRows<RunPlaceRow>({
  id: "run-places",
  useRows: useRunPlaceRows,
  Row: RunPlaceRowView,
  open: openRun,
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
    <div role="status" className={cn("flex items-start gap-2.5 rounded-lg border border-border bg-background px-3 py-2.5", className)}>
      <span aria-hidden className={cn("mt-0.5 flex size-5 shrink-0 items-center justify-center rounded-[5px]", note.tone === "waiting" ? "bg-warning/15 text-warning" : "bg-tint text-primary")}>
        <HugeiconsIcon icon={note.tone === "waiting" ? Clock01Icon : RepeatIcon} strokeWidth={2} className="size-3" />
      </span>
      <span className="flex min-w-0 flex-1 flex-col gap-0.5">
        <span className="text-sm text-foreground">{note.title}</span>
        {note.detail ? <span className="text-xs text-muted-foreground">{note.detail}</span> : null}
      </span>
      {note.billingChanged ? (
        <span className="flex h-[18px] shrink-0 items-center gap-1 rounded-sm bg-warning/15 px-1.5 text-2xs font-medium text-warning">
          <HugeiconsIcon icon={Wallet01Icon} strokeWidth={2} aria-hidden className="size-3" />
          Billing changed
        </span>
      ) : null}
    </div>
  );
}
