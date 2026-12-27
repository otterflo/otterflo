import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Link, useNavigate } from "@tanstack/react-router";
import { useMemo, useState } from "react";
import { AgentTile } from "@otterflo/ui/components/agent-tile";
import { Avatar, AvatarFallback } from "@otterflo/ui/components/avatar";
import { Button } from "@otterflo/ui/components/button";
import { toast } from "@otterflo/ui/components/sonner";
import { initials, useActiveWorkspace } from "@/lib/api/use-workspace";
import { at } from "@/lib/links";
import { useOpenItem } from "@/shell/use-open-item";
import { chatKeys, chatsApi } from "@/features/chats/api";
import { useRegisteredRows } from "@/features/inbox/row-registry";
import { useInboxItems } from "@/features/inbox/use-inbox";
import { instructionKeys, instructionsApi, instructionsInboxQuery } from "@/features/instructions/api";
import { memoryClient, memoryInboxQuery, memoryKeys } from "@/features/memory/api";
import { openRunSheet } from "@/features/runs/run-sheet-store";
import { agoText } from "@/features/files/home/reasons";
import { waitingCards, type WaitingAction, type WaitingCard } from "./waiting";

/*
 * "Waiting on you" (3QSS-0): up to three of the Inbox's items that need the person, newest first,
 * each answered from its own buttons, as in the Inbox. The count is everything that waits; "See
 * all" opens the Inbox. Nothing waiting leaves the section out.
 */

const SHOWN = 3;

/** What waits, as cards, and the team keys they come from (for the teamspace cards' status). */
export function useWaiting(): { cards: WaitingCard[]; total: number; loaded: boolean } {
  const { workspace } = useActiveWorkspace();
  const inbox = useInboxItems({});
  const registered = useRegisteredRows({ handled: null });
  const instructions = useQuery({ ...instructionsInboxQuery(workspace.id, "open"), retry: false, refetchInterval: 60_000 });
  const memory = useQuery({ ...memoryInboxQuery(workspace.id), retry: false, refetchInterval: 60_000 });
  return useMemo(() => {
    // Instructions requests and memory suggestions are drawn here as cards; the Inbox's other kinds are only counted.
    const otherCount = registered.needsYou.filter((row) => row.kind.id !== "instructions" && row.kind.id !== "memory").length;
    const { cards, total } = waitingCards({ inbox: inbox.needsYou, instructions: instructions.data ?? [], memory: memory.data ?? [], otherCount });
    return { cards, total, loaded: inbox.loaded };
  }, [inbox.needsYou, inbox.loaded, registered.needsYou, instructions.data, memory.data]);
}

export function WaitingSection({ cards, total, now }: { cards: readonly WaitingCard[]; total: number; now: Date }) {
  const { workspace } = useActiveWorkspace();
  const queryClient = useQueryClient();
  const opener = useOpenItem();
  const navigate = useNavigate();
  const [busy, setBusy] = useState<Record<string, WaitingAction>>({});
  if (total === 0) return null;

  const run = async (card: WaitingCard, action: WaitingAction) => {
    const { item } = card;
    if (item.kind === "memory") {
      setBusy((previous) => ({ ...previous, [card.key]: action }));
      try {
        if (action === "memory_add") {
          await memoryClient().addSuggestion(workspace.id, item.suggestion.id);
          toast.success(`Added to ${item.suggestion.project?.name ?? item.suggestion.team?.name ?? workspace.name}'s memory`);
        } else await memoryClient().dismissSuggestion(workspace.id, item.suggestion.id);
      } catch (error) {
        toast.error("Couldn't answer", { description: error instanceof Error ? error.message : undefined });
      } finally {
        setBusy(({ [card.key]: _, ...rest }) => rest);
        void queryClient.invalidateQueries({ queryKey: memoryKeys.all(workspace.id) });
      }
      return;
    }
    if (item.kind === "instructions") {
      setBusy((previous) => ({ ...previous, [card.key]: action }));
      try {
        if (action === "instructions_add") await instructionsApi.approve(workspace.id, item.request.id);
        else await instructionsApi.deny(workspace.id, item.request.id);
      } catch (error) {
        toast.error("Couldn't answer", { description: error instanceof Error ? error.message : undefined });
      } finally {
        setBusy(({ [card.key]: _, ...rest }) => rest);
        void queryClient.invalidateQueries({ queryKey: instructionKeys.all(workspace.id) });
      }
      return;
    }
    const entry = item.item;
    if (entry.kind === "approval") {
      if (action === "approve") {
        setBusy((previous) => ({ ...previous, [card.key]: action }));
        try {
          await chatsApi.decideApproval(entry.approval.id, "allow_once");
        } catch (error) {
          toast.error("Couldn't answer", { description: error instanceof Error ? error.message : undefined });
        } finally {
          setBusy(({ [card.key]: _, ...rest }) => rest);
          void queryClient.invalidateQueries({ queryKey: chatKeys.allApprovals(workspace.id) });
        }
        return;
      }
      const from = entry.approval.run;
      if (from?.taskId) opener.open({ kind: "task", id: from.taskId });
      else if (from?.chatId) opener.open({ kind: "chat", chat: { id: from.chatId } });
      else void navigate(at.inbox());
      return;
    }
    if (entry.kind === "review") {
      openRunSheet({ runId: entry.review.runId, ...(entry.context?.title ? { title: entry.context.title } : {}), ...(entry.review.path ? { path: entry.review.path } : {}) });
      return;
    }
    if (entry.kind === "access_request" || entry.kind === "access_denied") opener.open({ kind: "chat", chat: entry.entry.chat });
  };

  return (
    <section aria-labelledby="home-waiting" className="flex flex-col gap-3.5">
      <div className="flex h-6 items-center gap-2">
        <h2 id="home-waiting" className="text-md font-semibold tracking-[-0.015em] text-foreground">
          Waiting on you
        </h2>
        <span className="rounded-full bg-tint px-1.5 text-xs leading-4 font-semibold text-primary tabular-nums">{total}</span>
        <span className="flex-1" />
        {total > Math.min(cards.length, SHOWN) ? (
          <Link {...at.inbox()} className="text-[13px] font-medium text-primary outline-none hover:underline focus-visible:underline">
            See all
          </Link>
        ) : null}
      </div>
      {cards.length === 0 ? (
        <p className="text-xs text-muted-foreground">
          {total === 1 ? "One thing waits for you in the Inbox." : `${total} things wait for you in the Inbox.`}{" "}
          <Link {...at.inbox()} className="font-medium text-primary hover:underline">
            Open the Inbox
          </Link>
        </p>
      ) : (
        <ul className="grid grid-cols-1 gap-4 @3xl:grid-cols-3">
          {cards.slice(0, SHOWN).map((card) => (
            <li key={card.key} className="flex min-w-0 flex-col gap-3 rounded-xl border border-border p-4">
              <span className="flex items-center gap-2">
                {card.from.kind === "agent" ? (
                  <AgentTile size="sm" />
                ) : (
                  <Avatar size="xs" aria-hidden>
                    <AvatarFallback>{initials(card.from.name)}</AvatarFallback>
                  </Avatar>
                )}
                <span className="min-w-0 truncate text-xs font-medium text-muted-foreground">
                  {card.from.name} · {agoText(card.at, now)}
                </span>
              </span>
              <span className="flex min-w-0 grow flex-col gap-0.5">
                <span className="line-clamp-2 text-[15px] leading-[21px] font-semibold text-foreground">{card.title}</span>
                {card.body ? <span className="line-clamp-2 text-[13px] leading-[19px] text-muted-foreground">{card.body}</span> : null}
              </span>
              <span className="flex gap-2">
                {card.actions.map((action, index) => (
                  <Button
                    key={action.id}
                    variant={index === 0 ? "default" : "outline"}
                    loading={busy[card.key] === action.id}
                    disabled={Boolean(busy[card.key])}
                    onClick={(event) => {
                      // A double click's second half lands on the card that took this one's place.
                      if (event.detail <= 1) void run(card, action.id);
                    }}
                  >
                    {action.label}
                  </Button>
                ))}
              </span>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
