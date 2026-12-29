import { useQuery } from "@tanstack/react-query";
import { useEffect, useState, type MouseEventHandler, type ReactNode } from "react";
import { Button } from "@otterflo/ui/components/button";
import { Face } from "@otterflo/ui/components/face";
import { IconSlot, type PartIcon } from "@otterflo/ui/components/icon-slot";
import { toast } from "@otterflo/ui/components/sonner";
import { GitMergeIcon, Upload04Icon } from "@otterflo/ui/lib/icons";
import { agentDisplayName, type AgentLogoProps } from "@/lib/agents";
import { useActiveWorkspace } from "@/lib/api/use-workspace";
import { rowTime } from "@/lib/time";
import { useNow } from "@/lib/use-now";
import { useWaitingCards } from "@/features/chats/card-clicks";
import type { Approval } from "@/features/chats/run-types";
import { CardListContext } from "@/features/chats/waiting-card";
import { AgentCard } from "@/features/inbox/agent-card";
import { approvalKeyOf } from "@/features/inbox/approval-rows";
import { ApprovalView } from "@/features/inbox/approval-view";
import { ItemBody, ItemFooter, ItemStateProvider, useItemState } from "@/features/inbox/item-page";
import type { InboxViewProps } from "@/features/inbox/rows";
import { useDecide } from "@/features/inbox/use-decide";
import { workspaceAgentsQuery } from "@/features/settings/api";
import { allowAllCards, mergeAllCards } from "./group";
import type { AgentsGroupRow, MergeAllRow } from "./inbox-rows";
import { leadGroupTitle } from "./words";

/*
 * What the subagents of one lead ask, on one page, and the pull requests that can be merged together.
 * Each card is the one its chat has, with its own answers, and its keys work inside it alone. Allow all
 * answers the pushes (`git_push` only) and Merge all the merges, whose commits, files and checks all
 * stand above it.
 */

export function AgentsGroupView({ item, line, handled, onAnswered }: InboxViewProps<AgentsGroupRow>) {
  const { me } = useActiveWorkspace();
  const state = useItemState();
  const logoFor = useAgentLogos();
  const { group } = item;
  // One card has the page to itself, and keeps it when another comes: nothing moves under the person's hands.
  const [alone, setAlone] = useState<Approval | null>(() => (group.cards.length === 1 ? group.cards[0]! : null));
  const others = alone ? group.cards.filter((card) => card.id !== alone.id).length : 0;
  if (alone) {
    return (
      <ItemStateProvider value={others ? { ...state, open: { label: `See ${others} more`, onOpen: () => setAlone(null) } } : state}>
        <ApprovalView
          item={{ key: approvalKeyOf(alone), at: alone.createdAt, approval: alone, agent: logoFor(alone.run?.agent.id ?? "") }}
          line={line}
          handled={handled}
          onAnswered={others ? () => setAlone(null) : onAnswered}
        />
      </ItemStateProvider>
    );
  }
  const leadName = agentDisplayName(group.lead.agent);
  const pushes = allowAllCards(group, me.user.id);
  const merges = mergeAllCards(group.cards, me.user.id);
  return (
    <CardsPage
      title={line.title}
      detail={leadGroupTitle(leadName, null, group.agents)}
      label={`Cards from the subagents ${leadName} started`}
      cards={group.cards}
      all={[
        ...(pushes.length ? [{ label: `Allow all ${pushes.length} pushes`, icon: Upload04Icon, cards: pushes, failed: "Couldn't answer" }] : []),
        ...(merges.length ? [{ label: `Merge all ${merges.length}`, icon: GitMergeIcon, cards: merges, failed: "Couldn't merge" }] : []),
      ]}
      handled={handled}
      onAnswered={onAnswered}
    />
  );
}

export function MergeAllView({ item: { cards }, line, handled, onAnswered }: InboxViewProps<MergeAllRow>) {
  return (
    <CardsPage
      title={line.title}
      detail={line.from}
      label="Pull requests"
      cards={cards}
      all={[{ label: `Merge all ${cards.length}`, icon: GitMergeIcon, cards, failed: "Couldn't merge" }]}
      handled={handled}
      onAnswered={onAnswered}
    />
  );
}

/** One answer for several cards. */
interface AnswerAll {
  label: string;
  icon: PartIcon;
  cards: readonly Approval[];
  /** When some couldn't be given: "Couldn't merge". */
  failed: string;
}

interface CardsPageProps {
  title: string;
  detail: string;
  /** The list, for a screen reader. */
  label: string;
  cards: readonly Approval[];
  all: readonly AnswerAll[];
}

function CardsPage({ cards, all, handled, onAnswered, ...page }: CardsPageProps & { handled: boolean; onAnswered: () => void }) {
  const logoFor = useAgentLogos();
  const { deciding, decide } = useDecide();
  // Answered here and still on the list for a moment.
  const [answered, setAnswered] = useState<ReadonlySet<string>>(() => new Set());
  const open = cards.filter((card) => !answered.has(card.id));
  // Once one is answered the next stands where it stood: a click already on its way isn't an answer to that.
  const { onClickCapture } = useWaitingCards(open);
  const over = answered.size > 0 && (handled || open.length === 0);
  useEffect(() => {
    if (over) onAnswered();
    // Once, when the last one is answered.
  }, [over]);
  const settle = (ids: readonly string[]) => setAnswered((previous) => new Set([...previous, ...ids]));
  const answerAll = async ({ cards: some, failed }: AnswerAll) => {
    // Each is answered by itself, so one that is refused holds up no other.
    const given = await Promise.all(some.map((card) => decide(card, "allow_once", {}, { quiet: true })));
    const refused = given.filter((yes) => !yes).length;
    if (refused) toast.error(refused === some.length ? failed : `${failed} ${refused} of ${some.length}`);
    settle(some.filter((_, n) => given[n]).map((card) => card.id));
  };
  return (
    <AskedCardsView
      {...page}
      cards={handled ? [] : open}
      all={handled ? [] : all.map((each) => ({ ...each, cards: each.cards.filter((card) => !answered.has(card.id)) })).filter((each) => each.cards.length > 1)}
      busy={Object.keys(deciding).length > 0}
      draw={(card) => <AgentCard approval={card} agent={logoFor(card.run?.agent.id ?? "")} deciding={deciding} decide={decide} onAnswered={() => settle([card.id])} />}
      onAll={(each) => void answerAll(each)}
      onClickCapture={onClickCapture}
    />
  );
}

/** The page itself, drawn from what it is given. */
export function AskedCardsView({
  title,
  detail,
  label,
  cards,
  all,
  busy,
  draw,
  onAll,
  onClickCapture,
}: CardsPageProps & {
  /** An answer is on its way. */
  busy: boolean;
  draw: (card: Approval) => ReactNode;
  onAll: (all: AnswerAll) => void;
  onClickCapture?: MouseEventHandler<HTMLElement>;
}) {
  const now = useNow();
  const { offline } = useItemState();
  // One button for every card here is the page's filled one, and the cards' own are quiet beside it.
  const every = all.length === 1 && all[0]!.cards.length === cards.length;
  return (
    <ItemBody title={title} detail={detail}>
      {cards.length ? (
        <CardListContext value={{ all: every }}>
          <fieldset disabled={offline} className="contents">
            <ul aria-label={label} onClickCapture={onClickCapture} className="flex min-w-0 flex-col gap-5">
              {cards.map((card) => {
                const agent = card.run?.agent;
                const from = [agent ? agentDisplayName(agent) : null, [card.run?.taskId, card.run?.title].filter(Boolean).join(" "), rowTime(card.createdAt, now)];
                return (
                  <li key={card.id} className="flex min-w-0 flex-col gap-2">
                    <div className="flex min-w-0 items-center gap-2 text-xs text-muted-foreground">
                      {agent ? <Face agent={{ harness: agent.id, name: agentDisplayName(agent) }} size={20} /> : null}
                      <span className="min-w-0 wrap-anywhere">{from.filter(Boolean).join(" · ")}</span>
                    </div>
                    {draw(card)}
                  </li>
                );
              })}
            </ul>
          </fieldset>
        </CardListContext>
      ) : null}
      <ItemFooter bare>
        {all.length
          ? all.map((each) => (
              // No key answers several at once: one that just came would be among them.
              <Button key={each.failed} size="page" variant={every ? "default" : "outline"} disabled={busy} onClick={() => onAll(each)}>
                <IconSlot icon={each.icon} size={16} />
                {each.label}
              </Button>
            ))
          : null}
      </ItemFooter>
    </ItemBody>
  );
}

function useAgentLogos(): (agentId: string) => AgentLogoProps["agent"] {
  const { workspace } = useActiveWorkspace();
  const agents = useQuery({ ...workspaceAgentsQuery(workspace.id), staleTime: 60_000, retry: false }).data;
  return (agentId) => agents?.find((entry) => entry.id === agentId) ?? (agentId ? { id: agentId } : null);
}
