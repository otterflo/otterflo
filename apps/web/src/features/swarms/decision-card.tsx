import { useContext, useState, type FormEvent } from "react";
import { Button } from "@otterflo/ui/components/button";
import { ColorIcon } from "@otterflo/ui/components/color-icon";
import { Input } from "@otterflo/ui/components/input";
import { Clock01Icon, GitMergeIcon, HugeiconsIcon, MinusSignCircleIcon, Tick02Icon, UnavailableIcon } from "@otterflo/ui/lib/icons";
import { cn } from "@otterflo/ui/lib/utils";
import { AgentLogo, type AgentLogoProps } from "@/lib/agents";
import { getNode } from "@/lib/tree/tree-state";
import { AboutMark } from "@/features/chats/about-mark";
import { toolName } from "@/features/chats/approval-text";
import { ChatItemsChatContext } from "@/features/chats/item-cards/item-context";
import { useTree } from "@/features/chats/item-cards/item-resolve";
import type { Approval, ApprovalDecision, PersonRef } from "@/features/chats/run-types";
import { Answers, OutcomeLine, useOnCardPage, useYes, WaitingCard } from "@/features/chats/waiting-card";
import { PullTitleLink, WithItsPage } from "@/features/github/pull/pull-link";
import { readAskPerson, readAskToMerge } from "./parse";
import { QuestionPictures } from "./question-pictures";
import type { AskPerson, AskToMerge } from "./types";
import { linesText, mergeBranchesText } from "./words";

/*
 * Decision cards (contracts/agent-swarms.md, "Asking the person"): an agent asks with buttons
 * instead of a paragraph ending in a question. `ask_person` has its title, a summary, one to five
 * options, an optional "Other" answer and images; the choice goes back to the agent as the
 * person's answer. `ask_to_merge` shows the pull request, its checks, files and lines, with Merge
 * and Not yet. Answered, each folds to what was chosen; a pull request merged or closed elsewhere
 * folds to Merged or Closed. Built on the approval cards: the choice is the answer's message.
 */

const firstName = (name: string) => name.trim().split(/\s+/)[0] || name;

export interface DecisionCardProps {
  approval: Approval;
  agent: AgentLogoProps["agent"];
  agentName: string;
  viewerId: string;
  deciding: ApprovalDecision | undefined;
  /** `message`: the option chosen, or the person's own answer. */
  onDecide: (decision: ApprovalDecision, message?: string) => void;
  /** Opens an image the agent showed (a workspace file). */
  onOpenPath?: (path: string) => void;
}

export function AskPersonCard({ approval, ask, agent, agentName, viewerId, deciding, onDecide, onOpenPath }: DecisionCardProps & { ask: AskPerson }) {
  const mine = approval.requestedFor.userId === viewerId;
  const place = useQuestionPlace(ask.about, mine);
  const here = useContext(ChatItemsChatContext);
  // On its own page the answers are as large as what they decide, one under the other.
  const page = useOnCardPage();
  const [other, setOther] = useState("");
  const busy = deciding !== undefined;
  const [chosen, setChosen] = useState<string | null>(null);
  // One answer is filled, however many the agent called the main one.
  const main = ask.options.findIndex((option) => option.primary);
  const choose = (label: string) => {
    setChosen(label);
    onDecide("allow_once", label);
  };
  const submitOther = (event: FormEvent) => {
    event.preventDefault();
    if (other.trim()) choose(other.trim());
  };
  return (
    <WaitingCard
      approval={approval}
      viewerId={viewerId}
      icon={<AgentLogo agent={agent} size={16} />}
      title={<span dir="auto">{ask.title}</span>}
      label={`${agentName} asks: ${ask.title}`}
      note={place ? <AboutMark about={place} chatId={here ?? approval.run?.chatId ?? ""} /> : null}
    >
      {ask.summary ? (
        <p dir="auto" className="text-sm leading-5 wrap-anywhere whitespace-pre-wrap text-foreground">
          {ask.summary}
        </p>
      ) : null}
      {ask.images.length ? <QuestionPictures images={ask.images} mine={mine} onOpenPath={onOpenPath} /> : null}
      {mine && ask.options.length ? (
        <div role="group" aria-label="Answers" className={cn("flex min-w-0 gap-2", page ? "flex-col" : "flex-wrap")}>
          {ask.options.map((option, index) => (
            <Button
              key={index}
              variant={index === main ? "default" : "outline"}
              loading={busy && chosen === option.label}
              disabled={busy}
              onClick={() => choose(option.label)}
              // An answer can be a sentence: all of it is there to read.
              className={cn("h-auto max-w-full shrink text-left wrap-anywhere whitespace-normal", page ? "min-h-11 justify-start rounded-lg px-4 py-2.5 text-sm" : "min-h-7 py-1")}
            >
              {option.label}
            </Button>
          ))}
        </div>
      ) : null}
      {mine && ask.other ? (
        <form onSubmit={submitOther} className="flex min-w-0 items-center gap-2">
          <Input
            dir="auto"
            aria-label="Another answer"
            placeholder="Other"
            value={other}
            disabled={busy}
            onChange={(event) => setOther(event.target.value)}
            className="h-7 min-w-0 flex-1"
          />
          <Button type="submit" variant="outline" disabled={busy || !other.trim()} loading={busy && chosen === other.trim()}>
            Send
          </Button>
        </form>
      ) : null}
    </WaitingCard>
  );
}

/** The place a question is about. Somebody it doesn't ask, and who can't open the file, hears nothing of it. */
function useQuestionPlace(about: AskPerson["about"], mine: boolean): AskPerson["about"] {
  const tree = useTree();
  return about && !about.hidden && (mine || getNode(tree, about.id)) ? about : null;
}

function checksWords(checks: NonNullable<AskToMerge["pullRequest"]>["checks"]): { text: string; tone: string } | null {
  switch (checks) {
    case "passing":
      return { text: "Checks passing", tone: "text-success" };
    case "failing":
      return { text: "Checks failing", tone: "text-destructive" };
    case "pending":
      return { text: "Checks running", tone: "text-muted-foreground" };
    default:
      return null;
  }
}

export function AskToMergeCard({ approval, merge, viewerId, deciding, onDecide }: DecisionCardProps & { merge: AskToMerge }) {
  const { variant } = useYes();
  const mine = approval.requestedFor.userId === viewerId;
  const pr = merge.pullRequest;
  const checks = checksWords(pr?.checks ?? null);
  const counts = [pr?.files !== null && pr?.files !== undefined ? `${pr.files} ${pr.files === 1 ? "file" : "files"}` : null, linesText(pr?.lines ?? null)].filter(Boolean).join(" ");
  const busy = deciding !== undefined;
  const title = pr?.title ?? `Pull request #${merge.number}`;
  const branches = pr ? mergeBranchesText(pr) : null;
  return (
    <WaitingCard
      approval={approval}
      viewerId={viewerId}
      icon={<ColorIcon name="git" />}
      title={
        <>
          Merge #{merge.number}{" "}
          <PullTitleLink repo={merge.repo} path={merge.path} number={merge.number}>
            {title}
          </PullTitleLink>
          ?
        </>
      }
      label={`Merge #${merge.number}?`}
      note={
        <span className="flex min-w-0 flex-col gap-0.5">
          <span className="flex min-w-0 flex-wrap gap-x-1.5">
            {merge.repo ? <span className="wrap-anywhere">{merge.repo} </span> : null}
            {checks ? <span className={checks.tone}>{checks.text} </span> : null}
            {counts ? <span className="tabular-nums">{counts}</span> : null}
          </span>
          {branches ? <span className="wrap-anywhere">{branches}</span> : null}
          {pr?.fromFork ? <span className="font-medium text-destructive">From a fork</span> : null}
        </span>
      }
    >
      {merge.summary ? (
        <p dir="auto" className="text-sm leading-5 wrap-anywhere whitespace-pre-wrap text-foreground">
          {merge.summary}
        </p>
      ) : null}
      {pr?.blocked ? (
        <p className="text-xs wrap-anywhere text-muted-foreground">
          <span className="font-medium text-foreground">Can't merge now.</span> {pr.blocked}
        </p>
      ) : null}
      {mine ? (
        <Answers>
          <WithItsPage repo={merge.repo} path={merge.path} number={merge.number}>
            {(open) => (
              <Button variant={open ? "outline" : variant} shortcut="mod+enter" loading={deciding === "allow_once"} disabled={busy || Boolean(pr?.blocked)} onClick={() => onDecide("allow_once")}>
                <HugeiconsIcon icon={GitMergeIcon} strokeWidth={1.75} data-icon="inline-start" />
                Merge
              </Button>
            )}
          </WithItsPage>
          <Button variant={pr?.blocked ? "outline" : "ghost"} shortcut="mod+backspace" loading={deciding === "deny"} disabled={busy} onClick={() => onDecide("deny")}>
            Not yet
          </Button>
        </Answers>
      ) : null}
    </WaitingCard>
  );
}

/** A decision card whose question the card can read: it draws as one, else as any approval. */
export function isReadableDecision(approval: Pick<Approval, "tool" | "input" | "pullRequest">): boolean {
  const tool = toolName(approval.tool);
  if (tool === "ask_person") return readAskPerson(approval.input) !== null;
  if (tool === "ask_to_merge") return readAskToMerge(approval) !== null;
  return false;
}

/** A decision card that waits for an answer, or null for any other card. */
export function DecisionCard(props: DecisionCardProps) {
  const tool = toolName(props.approval.tool);
  // Merged or closed elsewhere: it folds, whatever the card still says.
  if (decisionSettled(props.approval)) return <DecisionOutcomeRow approval={props.approval} by={null} viewerId={props.viewerId} />;
  if (tool === "ask_person") {
    const ask = readAskPerson(props.approval.input);
    return ask ? <AskPersonCard {...props} ask={ask} /> : null;
  }
  if (tool === "ask_to_merge") {
    const merge = readAskToMerge(props.approval);
    return merge ? <AskToMergeCard {...props} merge={merge} /> : null;
  }
  return null;
}

/** How a decision card ended, from the viewer's side: "You chose Publish", "Merged", "Not yet". */
export function decisionOutcome(approval: Pick<Approval, "tool" | "status" | "message" | "input" | "pullRequest">, by: PersonRef | null | undefined, viewerId: string): string {
  const who = !by ? null : by.userId === viewerId ? "You" : firstName(by.name);
  const tool = toolName(approval.tool);
  if (tool === "ask_to_merge") {
    const state = readAskToMerge(approval)?.pullRequest?.state;
    if (state === "merged" || approval.status === "allowed") return who && approval.status === "allowed" ? `Merged by ${who === "You" ? "you" : who}` : "Merged";
    if (state === "closed") return "Closed";
    if (approval.status === "denied") return who ? `${who} said not yet` : "Not yet";
  } else if (approval.status === "allowed") {
    const chose = approval.message?.trim();
    return chose ? `${who ?? "Answered"}${who ? " chose" : ":"} ${chose}` : who ? `${who} answered` : "Answered";
  } else if (approval.status === "denied") {
    return who ? `${who} declined` : "Declined";
  }
  if (approval.status === "expired") return "Nobody answered in time";
  if (approval.status === "canceled") return "Closed";
  return "";
}

/** A merge card whose pull request merged or closed elsewhere: it folds even while pending. */
export function decisionSettled(approval: Pick<Approval, "tool" | "status" | "input" | "pullRequest">): boolean {
  if (approval.status !== "pending") return true;
  if (toolName(approval.tool) !== "ask_to_merge") return false;
  const state = readAskToMerge(approval)?.pullRequest?.state;
  return state === "merged" || state === "closed";
}

/** An answered decision card: its question, and what was chosen. */
export function DecisionOutcomeRow({ approval, by, viewerId }: { approval: Approval; by: PersonRef | null | undefined; viewerId: string }) {
  const tool = toolName(approval.tool);
  const merge = tool === "ask_to_merge" ? readAskToMerge(approval) : null;
  const ask = tool === "ask_person" ? readAskPerson(approval.input) : null;
  const outcome = decisionOutcome(approval, by, viewerId);
  const merged = merge && (merge.pullRequest?.state === "merged" || approval.status === "allowed");
  const icon = approval.status === "allowed" || merged ? (merge ? GitMergeIcon : Tick02Icon) : approval.status === "expired" ? Clock01Icon : approval.status === "denied" ? UnavailableIcon : MinusSignCircleIcon;
  const title = merge ? `Merge #${merge.number}${merge.pullRequest ? ` ${merge.pullRequest.title}` : ""}?` : (ask?.title ?? approval.title);
  return (
    <OutcomeLine icon={icon} good={approval.status === "allowed" || Boolean(merged)} label={title} outcome={outcome}>
      {title}
    </OutcomeLine>
  );
}
