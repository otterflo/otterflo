import { useState, type FormEvent } from "react";
import { Button } from "@otterflo/ui/components/button";
import { Card } from "@otterflo/ui/components/card";
import { Input } from "@otterflo/ui/components/input";
import {
  Clock01Icon,
  GitMergeIcon,
  GitPullRequestIcon,
  HugeiconsIcon,
  Image01Icon,
  MinusSignCircleIcon,
  Tick02Icon,
  UnavailableIcon,
} from "@otterflo/ui/lib/icons";
import { cn } from "@otterflo/ui/lib/utils";
import { AgentLogo, type AgentLogoProps } from "@/lib/agents";
import type { Approval, ApprovalDecision, PersonRef } from "@/features/chats/run-types";
import { toolName } from "@/features/chats/approval-text";
import { PullTitleLink } from "@/features/github/pull/pull-link";
import { readAskPerson, readAskToMerge } from "./parse";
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

function baseName(path: string): string {
  return path.slice(path.lastIndexOf("/") + 1) || path;
}

function Waiting({ approval }: { approval: Approval }) {
  return (
    <div className="flex items-center gap-1.5 text-xs font-medium text-warning">
      <HugeiconsIcon icon={Clock01Icon} strokeWidth={1.75} aria-hidden className="size-3.5" />
      Waiting for {firstName(approval.requestedFor.name)}
    </div>
  );
}

export function AskPersonCard({ approval, ask, agent, agentName, viewerId, deciding, onDecide, onOpenPath }: DecisionCardProps & { ask: AskPerson }) {
  const mine = approval.requestedFor.userId === viewerId;
  const [other, setOther] = useState("");
  const busy = deciding !== undefined;
  const [chosen, setChosen] = useState<string | null>(null);
  const choose = (label: string) => {
    setChosen(label);
    onDecide("allow_once", label);
  };
  const submitOther = (event: FormEvent) => {
    event.preventDefault();
    if (other.trim()) choose(other.trim());
  };
  return (
    <Card data-approval-card={approval.id} aria-label={ask.title} className="gap-0 border-warning/55 bg-background">
      <div className="flex flex-col gap-3 p-3.5">
        <div className="flex items-start gap-3">
          <AgentLogo agent={agent} size={28} builtInMark="sparkle" />
          <div className="flex min-w-0 flex-1 flex-col gap-1">
            <span className="text-sm font-semibold text-foreground">{ask.title}</span>
            <span className="text-xs text-muted-foreground">
              {agentName} asks {mine ? "you" : firstName(approval.requestedFor.name)}
            </span>
          </div>
        </div>
        {ask.summary ? <p className="text-sm leading-5 break-words whitespace-pre-wrap text-foreground">{ask.summary}</p> : null}
        {ask.images.length ? (
          <div className="flex flex-wrap gap-1.5">
            {ask.images.map((image) => (
              <button
                key={image.path}
                type="button"
                disabled={!onOpenPath}
                onClick={() => onOpenPath?.(image.path)}
                title={image.alt ?? image.path}
                className="flex h-6 max-w-60 items-center gap-1.5 rounded-sm border border-border bg-background px-1.5 text-xs text-foreground outline-none hover:bg-accent focus-visible:bg-accent"
              >
                <HugeiconsIcon icon={Image01Icon} strokeWidth={1.75} aria-hidden className="size-3.5 shrink-0 text-muted-foreground" />
                <span className="truncate">{image.alt ?? baseName(image.path)}</span>
              </button>
            ))}
          </div>
        ) : null}
        {mine ? (
          <div className="flex flex-col gap-2">
            <div className="flex flex-wrap gap-2" role="group" aria-label="Answers">
              {ask.options.map((option) => (
                <Button
                  key={option.label}
                  variant={option.primary ? "default" : "outline"}
                  loading={busy && chosen === option.label}
                  disabled={busy}
                  onClick={() => choose(option.label)}
                >
                  {option.label}
                </Button>
              ))}
            </div>
            {ask.other ? (
              <form onSubmit={submitOther} className="flex items-center gap-2">
                <Input aria-label="Another answer" placeholder="Other" value={other} disabled={busy} onChange={(event) => setOther(event.target.value)} className="h-7 flex-1" />
                <Button type="submit" variant="outline" disabled={busy || !other.trim()} loading={busy && chosen === other.trim()}>
                  Send
                </Button>
              </form>
            ) : null}
          </div>
        ) : (
          <Waiting approval={approval} />
        )}
      </div>
    </Card>
  );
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
  const mine = approval.requestedFor.userId === viewerId;
  const pr = merge.pullRequest;
  const checks = checksWords(pr?.checks ?? null);
  const counts = [pr?.files !== null && pr?.files !== undefined ? `${pr.files} ${pr.files === 1 ? "file" : "files"}` : null, linesText(pr?.lines ?? null)].filter(Boolean).join(" ");
  const busy = deciding !== undefined;
  const title = pr?.title ?? `Pull request #${merge.number}`;
  const branches = pr ? mergeBranchesText(pr) : null;
  return (
    <Card data-approval-card={approval.id} aria-label={`Merge #${merge.number}?`} className="gap-0 border-warning/55 bg-background">
      <div className="flex flex-col gap-3 p-3.5">
        <div className="flex items-start gap-3">
          <span className="flex size-7 shrink-0 items-center justify-center rounded-[7px] border border-border bg-muted">
            <HugeiconsIcon icon={GitPullRequestIcon} strokeWidth={1.75} aria-hidden className="size-4 text-foreground" />
          </span>
          <div className="flex min-w-0 flex-1 flex-col gap-1">
            <span className="text-sm font-semibold text-foreground">
              Merge #{merge.number}{" "}
              <PullTitleLink repo={merge.repo} path={merge.path} number={merge.number}>
                {title}
              </PullTitleLink>
              ?
            </span>
            <span className="flex min-w-0 items-center gap-1.5 text-xs text-muted-foreground">
              {merge.repo ? <span className="truncate">{merge.repo}</span> : null}
              {checks ? <span className={cn("shrink-0", checks.tone)}>{checks.text}</span> : null}
              {counts ? <span className="shrink-0 tabular-nums">{counts}</span> : null}
            </span>
            {branches ? <span className="truncate text-xs text-muted-foreground">{branches}</span> : null}
            {pr?.fromFork ? <span className="text-xs font-medium text-destructive">From a fork</span> : null}
          </div>
        </div>
        {merge.summary ? <p className="text-sm leading-5 break-words whitespace-pre-wrap text-foreground">{merge.summary}</p> : null}
        {pr?.blocked ? (
          <p className="text-xs text-muted-foreground">
            <span className="font-medium text-foreground">Can't merge now.</span> {pr.blocked}
          </p>
        ) : mine ? (
          <div className="flex items-center gap-2">
            <Button variant="ghost" shortcut="mod+backspace" loading={deciding === "deny"} disabled={busy} onClick={() => onDecide("deny")}>
              Not yet
            </Button>
            <span className="flex-1" />
            <Button shortcut="mod+enter" loading={deciding === "allow_once"} disabled={busy} onClick={() => onDecide("allow_once")}>
              <HugeiconsIcon icon={GitMergeIcon} strokeWidth={1.75} data-icon="inline-start" />
              Merge
            </Button>
          </div>
        ) : (
          <Waiting approval={approval} />
        )}
      </div>
    </Card>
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
    <div className="flex h-8 items-center gap-2.5 rounded-lg border border-border px-2.5" aria-label={title}>
      <HugeiconsIcon icon={icon} strokeWidth={1.75} aria-hidden className={cn("size-4 shrink-0", approval.status === "allowed" || merged ? "text-success" : "text-muted-foreground")} />
      <span className="min-w-0 flex-1 truncate text-sm text-foreground">{title}</span>
      <span className="max-w-[55%] shrink-0 truncate text-xs text-muted-foreground" title={approval.message ?? undefined}>
        {outcome}
      </span>
    </div>
  );
}
