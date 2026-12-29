import { createContext, useContext, useState, type ComponentType, type CSSProperties, type FormEvent, type KeyboardEvent, type ReactNode, type SyntheticEvent } from "react";
import { useTabWords } from "@/lib/tab-words";
import { Button } from "@otterflo/ui/components/button";
import { Card } from "@otterflo/ui/components/card";
import { IconSlot, type PartIcon } from "@otterflo/ui/components/icon-slot";
import { Input } from "@otterflo/ui/components/input";
import { useKbdPlatform } from "@otterflo/ui/components/kbd";
import { Tag } from "@otterflo/ui/components/tag";
import { KeyTooltip } from "@otterflo/ui/components/tooltip";
import { Alert02Icon, HugeiconsIcon, type IconSvgElement } from "@otterflo/ui/lib/icons";
import { matchesShortcut } from "@otterflo/ui/lib/shortcuts";
import { cn } from "@otterflo/ui/lib/utils";
import { firstName } from "./format";
import { APPROVAL_SHORTCUTS } from "./keys";
import type { Approval, ApprovalDecision } from "./run-types";

/*
 * What every card that waits for somebody has: what it asks, whom it waits for, everything there is to
 * read before an answer, and the answers, the one that says yes first and filled. It has the edge and
 * the type of the cards of what an agent made. Amber says "you", so only the person it waits for sees any.
 * Answered, a card is one quiet line.
 */

/** Whom a card waits for. `why`: the tooltip, why nobody else can answer. */
export function WaitsFor({ mine, name, why }: { mine: boolean; name: string; why?: string }) {
  return mine ? (
    <Tag tone="amber" title={why}>
      Waiting for you
    </Tag>
  ) : (
    <span title={why} className="min-h-5 py-0.5 text-[12px] leading-4 text-muted-foreground">
      Waiting for {firstName(name) || "its person"}
    </span>
  );
}

export interface WaitingCardProps {
  approval: Pick<Approval, "id" | "requestedFor">;
  viewerId: string;
  /** What it is about: a file, a task, an app, else the agent that asks. */
  icon: PartIcon;
  /** The question, whole. */
  title: ReactNode;
  /** The question again, for a screen reader that comes to the card. */
  label: string;
  /** What a yes does, in a sentence. */
  note?: ReactNode;
  /** `goesOut(approval)`: only keys inside the card answer it, and no click does right after it came (./card-clicks.ts). */
  goesOut?: boolean;
  /** What a page of its own has at its top, in place of the question and the note: an email's subject, and whom it goes to. */
  head?: CardHead;
  className?: string;
  children?: ReactNode;
}

export interface CardHead {
  /** A quiet word over the title: "Subject". */
  above?: ReactNode;
  title: ReactNode;
  detail?: ReactNode;
  /** Between that and what there is to read: an email of several, each with its own. */
  tabs?: ReactNode;
}

/** The answers, the yes first. `left`: how long it still waits. */
export interface AnswersProps {
  /** What a yes does, where a page of its own has room for it: "Goes out when you press Send". */
  words?: ReactNode;
  left?: ReactNode;
  children: ReactNode;
}

/** A part of what a card shows, as the message box says it: "The last line". */
export interface CardPart {
  /** Tells it from the others on its card. */
  key: string;
  kind: "passage" | "file" | "step" | "choice" | "commit";
  label: string;
  /** The words themselves. */
  text?: string;
  /** Which of several it is in: an email of a batch, by its place in it. */
  in?: { id: string; label: string };
}

export interface PartProps {
  part: CardPart;
  className?: string;
  style?: CSSProperties;
  children: ReactNode;
}

/**
 * A card can be a page of its own, in the Inbox (features/inbox/card-page.tsx). The page draws its frame:
 * the question as the page's title, everything under it whole, and the answers at its end. What a card
 * says and what answers it is the same in both places. Null in a chat.
 */
export interface CardPage {
  Card: ComponentType<WaitingCardProps>;
  Answers: ComponentType<AnswersProps>;
  Part: ComponentType<PartProps>;
}
export const CardPageContext = createContext<CardPage | null>(null);

/** The card is a page of its own: there is room for all of it. */
export const useOnCardPage = (): boolean => useContext(CardPageContext) !== null;

/**
 * Several cards stand under each other on one page. `all`: a button of the page answers every one of them,
 * and that is the filled one there. Null where a card stands by itself, as in a chat.
 */
export const CardListContext = createContext<{ all: boolean } | null>(null);

/**
 * How the button that says yes looks here. A chat's says its key. A page's doesn't, and its tooltip does;
 * nor does one of several, whose key works only inside its own card.
 */
export function useYes(): { showShortcut: boolean; variant: "default" | "outline" } {
  const page = useOnCardPage();
  const list = useContext(CardListContext);
  return { showShortcut: !page && !list, variant: list?.all ? "outline" : "default" };
}

/** An agent works with the access of one person, so its cards are that person's to answer. */
const whyOnly = (name: string | null): string =>
  name === null ? "The agent works with your access here, so only you can answer" : `The agent works with ${firstName(name) || "one person"}'s access here, so nobody else can answer`;

export function WaitingCard(props: WaitingCardProps) {
  const page = useContext(CardPageContext);
  if (page) return <page.Card {...props} />;
  const { approval, viewerId, icon, title, label, note, goesOut = false, className, children } = props;
  const mine = approval.requestedFor.userId === viewerId;
  return (
    // A click on it puts the focus there, so its keys work.
    <Card
      role="group"
      tabIndex={-1}
      data-approval-card={approval.id}
      data-goes-out={goesOut || undefined}
      aria-label={label}
      className={cn("gap-3 rounded-lg p-3 focus-visible:border-border-focus", className)}
    >
      <div className="flex min-w-0 items-start gap-2.5">
        <IconSlot icon={icon} className="mt-0.5" />
        <div className="flex min-w-0 flex-1 flex-col gap-1">
          {/* On a narrow chat whom it waits for goes under the question. */}
          <div className="flex min-w-0 flex-wrap items-start gap-x-2.5 gap-y-1">
            <span className="min-w-0 flex-[1_1_180px] text-sm font-medium wrap-anywhere text-foreground">{title}</span>
            <WaitsFor mine={mine} name={approval.requestedFor.name} why={whyOnly(mine ? null : approval.requestedFor.name)} />
          </div>
          {note ? <div className="text-[12px] leading-4 wrap-anywhere text-muted-foreground">{note}</div> : null}
        </div>
      </div>
      {children}
    </Card>
  );
}

/** They go under each other where the chat is narrow. */
export function Answers(props: AnswersProps) {
  const page = useContext(CardPageContext);
  if (page) return <page.Answers {...props} />;
  const { left, children } = props;
  return (
    <div className="flex min-w-0 flex-wrap items-center gap-2">
      {children}
      {left}
    </div>
  );
}

/** A part of what the card shows. On a page of its own it can be pointed at, to say what to change there. */
export function Part(props: PartProps) {
  const page = useContext(CardPageContext);
  if (page) return <page.Part {...props} />;
  return (
    <div className={props.className} style={props.style}>
      {props.children}
    </div>
  );
}

/** How long a card still waits: quiet, and plain in its last minute. */
export function TimeLeft({ left, title }: { left: { label: string; ms: number } | null; title?: string }) {
  if (!left) return null;
  return (
    <span title={title} className={cn("ml-auto text-[12px] leading-4 whitespace-nowrap tabular-nums", left.ms < 60_000 ? "font-medium text-foreground" : "text-muted-foreground")}>
      {left.label} left
    </span>
  );
}

/** Something to know before an answer: part of it was cut, it uses the person's own plan, others will read it. */
export function CardNote({ icon = Alert02Icon, children }: { icon?: IconSvgElement; children: ReactNode }) {
  return (
    <p className="flex min-w-0 items-start gap-1.5 text-xs text-foreground">
      <HugeiconsIcon icon={icon} strokeWidth={1.75} aria-hidden className="mt-0.5 size-3.5 shrink-0 text-muted-foreground" />
      <span className="min-w-0 wrap-anywhere">{children}</span>
    </p>
  );
}

/**
 * Closing a field that opened in a card gives the focus back: to where it was (the message box, whose
 * key opened it), else to the card, so its keys work on.
 */
export function useFocusBack(): (event: SyntheticEvent<HTMLElement>) => void {
  // Read while it is drawn, before the field takes the focus.
  const [before] = useState(() => (typeof document === "undefined" ? null : (document.activeElement as HTMLElement | null)));
  return ({ currentTarget }) => {
    const card = currentTarget.closest<HTMLElement>("[data-approval-card]");
    const there = before?.isConnected && before !== document.body && !card?.contains(before) ? before : card;
    there?.focus({ preventScroll: true });
  };
}

/** The reason field Deny opens. ⌘⌫ again on an empty reason denies without one. */
export function DenyForm({
  approvalId,
  agentName,
  deciding,
  onCancel,
  onDeny,
}: {
  /** Its words wait under it when the person looks something up first. */
  approvalId: string;
  agentName: string;
  deciding: ApprovalDecision | undefined;
  onCancel: () => void;
  onDeny: (message?: string) => void;
}) {
  const [kept, setReason] = useTabWords(`no.${approvalId}`);
  const reason = kept ?? "";
  const platform = useKbdPlatform();
  const giveBack = useFocusBack();
  const busy = deciding !== undefined;
  const submit = (event: FormEvent) => {
    event.preventDefault();
    onDeny(reason);
  };
  const onKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    // Held down, the ⌘⌫ that opened this field would deny before a word is typed.
    if (!reason && !event.repeat && matchesShortcut(event.nativeEvent, APPROVAL_SHORTCUTS.deny, platform)) {
      event.preventDefault();
      onDeny();
    }
  };
  return (
    <form onSubmit={submit} className="flex min-w-0 flex-wrap items-center gap-2">
      <Input
        autoFocus
        dir="auto"
        aria-label="Why not? Optional, it goes back to the agent"
        placeholder={`Tell ${agentName} why (optional)`}
        value={reason}
        maxLength={2000}
        onChange={(event) => setReason(event.target.value || null)}
        onKeyDown={onKeyDown}
        disabled={busy}
        className="h-7 min-w-0 flex-[1_1_180px]"
      />
      <KeyTooltip keys="enter">
        <Button type="submit" variant="destructive" loading={deciding === "deny"} disabled={busy && deciding !== "deny"}>
          Deny
        </Button>
      </KeyTooltip>
      <Button
        type="button"
        variant="ghost"
        shortcut="escape"
        disabled={busy}
        onClick={(event) => {
          giveBack(event);
          onCancel();
        }}
      >
        Cancel
      </Button>
    </form>
  );
}

/** How a card ended, on one quiet line: its mark, what it asked, and what became of it. */
export function OutcomeLine({ icon, good = false, label, outcome, children }: { icon: IconSvgElement; good?: boolean; /** The question, for screen readers. */ label: string; outcome: string; children: ReactNode }) {
  return (
    <div role="group" aria-label={label} className="flex min-w-0 items-start gap-2 text-sm text-muted-foreground">
      <HugeiconsIcon icon={icon} strokeWidth={1.75} aria-hidden className={cn("mt-0.5 size-4 shrink-0", good && "text-success")} />
      <span className="min-w-0 wrap-anywhere">
        {children}
        {outcome ? ` · ${outcome}` : null}
      </span>
    </div>
  );
}
