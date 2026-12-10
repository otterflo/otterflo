import { useState, type FormEvent } from "react";
import { Button } from "@otterflo/ui/components/button";
import { Card } from "@otterflo/ui/components/card";
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "@otterflo/ui/components/collapsible";
import { Textarea } from "@otterflo/ui/components/textarea";
import { Tooltip, TooltipContent, TooltipTrigger } from "@otterflo/ui/components/tooltip";
import {
  ArrowDown01Icon,
  ArrowRight01Icon,
  CheckListIcon,
  Clock01Icon,
  HugeiconsIcon,
  MinusSignCircleIcon,
  PencilEdit02Icon,
  Tick02Icon,
  UnavailableIcon,
} from "@otterflo/ui/lib/icons";
import { cn } from "@otterflo/ui/lib/utils";
import { ChatMarkdown } from "./chat-markdown";
import { timeLeft } from "./format";
import { APPROVAL_SHORTCUTS } from "./keys";
import { planHeadline, planLabel, type ApprovalPlan } from "./plan";
import { planAnswerBody, planCardView, planThenLine, type PlanAction, type PlanApproval } from "./plan-text";
import type { ApprovalDecision } from "./run-types";
import { useNow } from "./use-now";

/*
 * The plan card (contracts/agent-runs.md, "Plan first"): a run started plan first looked around
 * without changing anything, and proposes what it will do. The person the run acts for approves
 * the plan (⌘↵), and the run carries on in its mode; asks for changes (⌘⌫ opens the field), and
 * the agent revises the plan and proposes it again; or cancels it, which ends the run. Everyone
 * else sees whom it waits for. Answered, it folds into one quiet line, as the other cards do.
 */

export interface PlanCardProps {
  approval: PlanApproval;
  agentName: string;
  viewerId: string;
  /** The answer on its way to the API. */
  deciding: ApprovalDecision | undefined;
  /** The field for what to change is open: the chat's ⌘⌫ opens it, as it opens a denial's reason. */
  changing: boolean;
  onChangingChange: (changing: boolean) => void;
  /** `cancel`: Cancel, which denies the plan and ends the run. */
  onDecide: (decision: ApprovalDecision, message?: string, options?: { cancel?: boolean }) => void;
  className?: string;
}

export function PlanCard({ approval, agentName, viewerId, deciding, changing, onChangingChange, onDecide, className }: PlanCardProps) {
  const now = useNow(1_000, approval.status === "pending" && Boolean(approval.expiresAt));
  const [chosen, setChosen] = useState<PlanAction | null>(null);
  const left = timeLeft(approval.expiresAt, now);
  const view = planCardView(approval, viewerId, { expired: Boolean(approval.expiresAt) && left === null });
  if (view.state === "answered") return <PlanOutcomeRow approval={approval} expired={approval.status === "pending"} className={className} />;

  const busy = deciding !== undefined;
  const approving = deciding === "allow_once" || deciding === "always_allow";
  const then = planThenLine(approval.plan.mode);
  const answer = (action: PlanAction, feedback?: string) => {
    const body = planAnswerBody(action, feedback);
    if (!body || busy) return;
    setChosen(action);
    onDecide(body.decision, "message" in body ? body.message : undefined, "cancel" in body ? { cancel: true } : undefined);
  };

  return (
    // It stands on its own while it waits, in amber, the color for "needs you", as the other cards do.
    <Card data-approval-card={approval.id} aria-label={`${agentName} has a plan`} className={cn("gap-0 border-warning/55 bg-background", className)}>
      <div className="flex flex-col gap-3 p-3.5">
        <div className="flex items-start gap-3">
          <span className="flex size-7 shrink-0 items-center justify-center rounded-[7px] border border-border bg-muted">
            <HugeiconsIcon icon={CheckListIcon} strokeWidth={1.5} aria-hidden className="size-4 text-foreground" />
          </span>
          <div className="flex min-w-0 flex-1 flex-col gap-1">
            <span className="text-sm font-semibold text-foreground">{agentName} has a plan</span>
            {then ? <span className="text-xs text-muted-foreground">{then}</span> : null}
          </div>
          {view.answerable && left ? (
            <span className={cn("flex h-5 shrink-0 items-center gap-1.25 text-xs", left.ms < 60_000 ? "text-warning" : "text-muted-foreground")}>
              <HugeiconsIcon icon={Clock01Icon} strokeWidth={1.75} aria-hidden className="size-3.5" />
              {left.label} left
            </span>
          ) : null}
        </div>
        <PlanBody plan={approval.plan} />
      </div>
      {!view.answerable ? (
        <div className="flex items-center gap-1.5 px-3.5 pb-3.5 text-xs font-medium text-warning">
          <HugeiconsIcon icon={Clock01Icon} strokeWidth={1.75} aria-hidden className="size-3.5" />
          Waiting for {view.waitingFor}
        </div>
      ) : changing ? (
        <ChangeForm agentName={agentName} busy={busy} sending={busy && chosen === "change"} onBack={() => onChangingChange(false)} onSend={(feedback) => answer("change", feedback)} />
      ) : (
        <div className="flex items-center gap-2 px-3.5 pb-3.5">
          <Tooltip>
            <TooltipTrigger render={<Button variant="ghost" loading={busy && chosen === "cancel"} disabled={busy} onClick={() => answer("cancel")} />}>Cancel</TooltipTrigger>
            <TooltipContent>Cancels the plan and ends the run</TooltipContent>
          </Tooltip>
          <span className="flex-1" />
          <Button variant="outline" shortcut={APPROVAL_SHORTCUTS.deny} disabled={busy} onClick={() => onChangingChange(true)}>
            Change plan
          </Button>
          <Button shortcut={APPROVAL_SHORTCUTS.allow_once} showShortcut loading={approving} disabled={busy && !approving} onClick={() => answer("approve")}>
            Approve plan
          </Button>
        </div>
      )}
    </Card>
  );
}

/** The plan itself: its summary, the numbered steps, and the details folded under "Details". */
function PlanBody({ plan }: { plan: ApprovalPlan }) {
  return (
    <div className="flex flex-col gap-2.5">
      {plan.summary ? <p className="text-sm leading-5 break-words whitespace-pre-wrap text-foreground">{plan.summary}</p> : null}
      {plan.steps.length ? (
        <ol aria-label="Steps" className="list-decimal space-y-1 pl-5 text-sm leading-5 text-foreground marker:text-muted-foreground">
          {plan.steps.map((step, index) => (
            <li key={index} className="pl-0.5 break-words">
              {step}
            </li>
          ))}
        </ol>
      ) : null}
      {plan.details ? <PlanDetails details={plan.details} /> : null}
    </div>
  );
}

function PlanDetails({ details }: { details: string }) {
  const [open, setOpen] = useState(false);
  return (
    <Collapsible open={open} onOpenChange={setOpen}>
      <CollapsibleTrigger className="-ml-1 flex h-6 items-center gap-1 rounded-sm px-1 text-xs font-medium text-muted-foreground outline-none hover:text-foreground focus-visible:bg-accent focus-visible:text-foreground">
        <HugeiconsIcon icon={open ? ArrowDown01Icon : ArrowRight01Icon} strokeWidth={2} aria-hidden className="size-3.5" />
        Details
      </CollapsibleTrigger>
      <CollapsibleContent>
        <div className="mt-1.5 max-h-80 overflow-y-auto rounded-md border border-border bg-muted px-3 py-2">
          <ChatMarkdown text={details} />
        </div>
      </CollapsibleContent>
    </Collapsible>
  );
}

/** Change plan's field: what to change goes back to the agent, which revises the plan. Send waits for words. */
function ChangeForm({
  agentName,
  busy,
  sending,
  onBack,
  onSend,
}: {
  agentName: string;
  busy: boolean;
  sending: boolean;
  onBack: () => void;
  onSend: (feedback: string) => void;
}) {
  const [feedback, setFeedback] = useState("");
  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (feedback.trim()) onSend(feedback);
  };
  return (
    <form onSubmit={submit} className="flex flex-col gap-2 px-3.5 pb-3.5">
      <Textarea
        autoFocus
        aria-label="What should change? It goes back to the agent"
        placeholder={`Tell ${agentName} what to change`}
        value={feedback}
        maxLength={2000}
        disabled={busy}
        onChange={(event) => setFeedback(event.target.value)}
        className="max-h-48 min-h-16 bg-background"
      />
      <div className="flex items-center justify-end gap-2">
        <Button type="button" variant="ghost" shortcut="escape" disabled={busy} onClick={onBack}>
          Back
        </Button>
        <Button type="submit" shortcut={APPROVAL_SHORTCUTS.allow_once} loading={sending} disabled={busy || !feedback.trim()}>
          Send
        </Button>
      </div>
    </form>
  );
}

/** An answered plan card: one quiet line with the plan and how it ended. */
export function PlanOutcomeRow({ approval, expired = false, className }: { approval: PlanApproval; expired?: boolean; className?: string }) {
  const view = planCardView(approval, "", { expired });
  const answer = view.state === "answered" ? view.answer : null;
  const line = view.state === "answered" ? view.line : "";
  const icon =
    answer === "approved"
      ? Tick02Icon
      : answer === "changed"
        ? PencilEdit02Icon
        : answer === "canceled"
          ? UnavailableIcon
          : expired || approval.status === "expired"
            ? Clock01Icon
            : MinusSignCircleIcon;
  return (
    <div className={cn("flex h-8 items-center gap-2.5 rounded-lg border border-border px-2.5", className)} aria-label={planLabel(approval.plan)}>
      <HugeiconsIcon icon={icon} strokeWidth={1.75} aria-hidden className={cn("size-4 shrink-0", answer === "approved" ? "text-success" : "text-muted-foreground")} />
      <span className="min-w-0 flex-1 truncate text-sm text-foreground">{planHeadline(approval.plan) || "Plan"}</span>
      <span className="max-w-[55%] shrink-0 truncate text-xs text-muted-foreground" title={line || undefined}>
        {line}
      </span>
    </div>
  );
}

/** The selected plan in the Inbox (features/inbox/inbox-page.tsx): the card itself, as a decision card shows there. */
export function InboxPlanItem({ itemKey, ...props }: PlanCardProps & { itemKey: string }) {
  return (
    <div role="listitem" data-inbox-key={itemKey} aria-selected className="border-b border-border bg-muted px-4 pt-3 pb-3.5">
      <PlanCard {...props} />
    </div>
  );
}
