import { createContext, useContext, useEffect, useRef, type ReactNode } from "react";
import { ChangedBar } from "@otterflo/ui/components/changed-bar";
import { Pointable } from "@otterflo/ui/components/pointed";
import { ButtonSizeContext } from "@otterflo/ui/lib/control-size";
import { cn } from "@otterflo/ui/lib/utils";
import { toolName, waitLine } from "@/features/chats/approval-text";
import { useNow } from "@/features/chats/use-now";
import type { Approval } from "@/features/chats/run-types";
import { CardPageContext, type AnswersProps, type CardPage, type CardPart, type PartProps, type WaitingCardProps } from "@/features/chats/waiting-card";
import { ItemBody, ItemFooter, ItemSheet, useItemState } from "./item-page";

/*
 * An agent's card as a page of its own. It is the card the chat has (features/chats/approval-card.tsx),
 * with the same words and answers: only its frame is this page's. The question is the title, or what
 * the card puts there (an email's subject), all there is to read stands in one sheet, and the answers
 * at its end.
 */

/** What the frame says that the card doesn't hand it. */
interface CardOnPage {
  approval: Approval;
  agentName: string;
  /** In place of the card's own question: "Go ahead with this plan?". */
  title?: string;
}

const CardOnPageContext = createContext<CardOnPage | null>(null);

/** What the person points at in the card, for their next message. */
export interface Pointing {
  part: CardPart | null;
  onPoint: (part: CardPart | null) => void;
}

/** Null: the card's own chat isn't beside it, so there is nowhere to say something about a part of it, and nothing can be pointed at. */
export const PointingContext = createContext<Pointing | null>(null);

/** The card took the place of the one that was open: what changed, and whether a part of it said the same before. */
export const ChangedCardContext = createContext<{ label: string; same: (words: string) => boolean } | null>(null);

/** Draws the agent's card in it as a page. */
export function AsCardPage({ children, ...card }: CardOnPage & { children: ReactNode }) {
  return (
    <CardOnPageContext value={card}>
      <CardPageContext value={PAGE}>{children}</CardPageContext>
    </CardOnPageContext>
  );
}

/** The chat's fields are small, and its buttons (`ButtonSizeContext`). On a page they are as large as a page's own. */
const FIELD_SIZE = "[&_[data-slot=input]]:h-9 [&_[data-slot=input]]:rounded-[9px] [&_[data-slot=input]]:text-sm";

/** The field a "no" opens takes the answers' place, and their room. */
const FIELD_AT_END =
  "[&>form:last-child:not(:has([data-slot=item-footer]))]:-mx-(--sheet-x) [&>form:last-child:not(:has([data-slot=item-footer]))]:mt-2.5 [&>form:last-child:not(:has([data-slot=item-footer]))]:-mb-6 [&>form:last-child:not(:has([data-slot=item-footer]))]:border-t [&>form:last-child:not(:has([data-slot=item-footer]))]:border-line-subtle [&>form:last-child:not(:has([data-slot=item-footer]))]:py-3.5 [&>form:last-child:not(:has([data-slot=item-footer]))]:pr-5 [&>form:last-child:not(:has([data-slot=item-footer]))]:pl-(--sheet-x)";

function PageCard({ approval, title, label, note, head, goesOut = false, className, children }: WaitingCardProps) {
  const { end } = useItemState();
  const card = useContext(CardOnPageContext);
  // A question's answers are its options, so its end has only how long there is for one.
  const ends = Boolean(end) || (card && toolName(card.approval.tool) === "ask_person");
  return (
    <ItemBody above={head?.above} title={head?.title ?? card?.title ?? title} detail={head ? head.detail : note}>
      {head?.tabs}
      {/* The chat's small card leads here and gives it the focus (features/chats/card-on-page.tsx). */}
      <ItemSheet role="group" tabIndex={-1} data-approval-card={approval.id} data-goes-out={goesOut || undefined} aria-label={label} className={cn(FIELD_SIZE, FIELD_AT_END, className)}>
        <ButtonSizeContext value="page">
          {children}
          {ends ? <ItemFooter note={<WaitLine />} /> : null}
        </ButtonSizeContext>
      </ItemSheet>
    </ItemBody>
  );
}

const PageAnswers = ({ words, children }: AnswersProps) => (
  <ItemFooter words={words} note={<WaitLine />}>
    {children}
  </ItemFooter>
);

/** How long there is for an answer, and what comes after: "Otterflo waits 4 more minutes, then carries on without it". */
function WaitLine() {
  const card = useContext(CardOnPageContext);
  const now = useNow(10_000, Boolean(card?.approval.expiresAt));
  return card ? waitLine(card.approval, card.agentName, now) : null;
}

/** A click on a part points at it, so the next message is about it. It never sends anything. */
function PagePart({ part, className, style, children }: PartProps) {
  const pointing = useContext(PointingContext);
  const changed = useContext(ChangedCardContext);
  const bar = changed && !changed.same(part.text ?? part.label) ? <ChangedBar label={changed.label} className="absolute inset-y-0.5 -left-[13px]" /> : null;
  const { key } = part;
  const latest = useRef(pointing);
  useEffect(() => {
    latest.current = pointing;
  });
  // What is pointed at is on the page: opening another email of the batch lets it go.
  useEffect(
    () => () => {
      if (latest.current?.part?.key === key) latest.current.onPoint(null);
    },
    [key],
  );
  if (!pointing) {
    return (
      <div className={cn(bar && "relative", className)} style={style}>
        {bar}
        {children}
      </div>
    );
  }
  return (
    <Pointable pointed={pointing.part?.key === key} label={part.label} onPoint={() => pointing.onPoint(part)} className={className} style={style}>
      {bar}
      {children}
    </Pointable>
  );
}

const PAGE: CardPage = { Card: PageCard, Answers: PageAnswers, Part: PagePart };
