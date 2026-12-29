import { useState, type FormEvent } from "react";
import { Button } from "@otterflo/ui/components/button";
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "@otterflo/ui/components/collapsible";
import { Textarea } from "@otterflo/ui/components/textarea";
import { Tooltip, TooltipContent, TooltipTrigger } from "@otterflo/ui/components/tooltip";
import { ArrowRight01Icon, CheckListIcon, Clock01Icon, HugeiconsIcon, MinusSignCircleIcon, PencilEdit02Icon, Tick02Icon, UnavailableIcon } from "@otterflo/ui/lib/icons";
import { cn } from "@otterflo/ui/lib/utils";
import { firstWords } from "@/features/plugins/words";
import { ChatMarkdown } from "./chat-markdown";
import { timeLeft } from "./format";
import { APPROVAL_SHORTCUTS } from "./keys";
import { planHeadline, planLabel, type ApprovalPlan } from "./plan";
import { planAnswerBody, planCardView, planThenLine, type PlanAction, type PlanApproval } from "./plan-text";
import type { ApprovalDecision } from "./run-types";
import { useNow } from "./use-now";
import { Answers, OutcomeLine, Part, TimeLeft, useFocusBack, useYes, WaitingCard } from "./waiting-card";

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
  const yes = useYes();
  const left = timeLeft(approval.expiresAt, now);
  const view = planCardView(approval, viewerId, { expired: Boolean(approval.expiresAt) && left === null });
  if (view.state === "answered") return <PlanOutcomeRow approval={approval} expired={approval.status === "pending"} className={className} />;

  const busy = deciding !== undefined;
  const approving = deciding === "allow_once" || deciding === "always_allow";
  const says = `${agentName} has a plan`;
  const answer = (action: PlanAction, feedback?: string) => {
    const body = planAnswerBody(action, feedback);
    if (!body || busy) return;
    setChosen(action);
    onDecide(body.decision, "message" in body ? body.message : undefined, "cancel" in body ? { cancel: true } : undefined);
  };

  return (
    <WaitingCard approval={approval} viewerId={viewerId} icon={CheckListIcon} title={says} label={says} note={planThenLine(approval.plan.mode)} className={className}>
      <PlanBody plan={approval.plan} />
      {!view.answerable ? null : changing ? (
        <ChangeForm agentName={agentName} busy={busy} sending={busy && chosen === "change"} onBack={() => onChangingChange(false)} onSend={(feedback) => answer("change", feedback)} />
      ) : (
        <Answers left={<TimeLeft left={left} />}>
          <Button {...yes} shortcut={APPROVAL_SHORTCUTS.allow_once} loading={approving} disabled={busy && !approving} onClick={() => answer("approve")}>
            Approve plan
          </Button>
          <Button variant="outline" shortcut={APPROVAL_SHORTCUTS.deny} disabled={busy} onClick={() => onChangingChange(true)}>
            Change plan
          </Button>
          <Tooltip>
            <TooltipTrigger render={<Button variant="ghost" loading={busy && chosen === "cancel"} disabled={busy} onClick={() => answer("cancel")} />}>Cancel</TooltipTrigger>
            <TooltipContent>Cancels the plan and ends the run</TooltipContent>
          </Tooltip>
        </Answers>
      )}
    </WaitingCard>
  );
}

/** The plan itself: its summary, the numbered steps, and the details folded under "Details". */
function PlanBody({ plan }: { plan: ApprovalPlan }) {
  return (
    <div className="flex min-w-0 flex-col gap-2.5">
      {plan.summary ? (
        <p dir="auto" className="text-sm leading-5 wrap-anywhere whitespace-pre-wrap text-foreground">
          {plan.summary}
        </p>
      ) : null}
      {plan.steps.length ? (
        <ol aria-label="Steps" className="list-decimal space-y-1 ps-5 text-sm leading-5 text-foreground marker:text-muted-foreground">
          {plan.steps.map((step, index) => (
            <li key={index} className="ps-0.5 wrap-anywhere">
              <Part part={{ key: `step${index}`, kind: "step", label: firstWords(step), text: step }}>
                <span dir="auto">{step}</span>
              </Part>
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
        <HugeiconsIcon icon={ArrowRight01Icon} strokeWidth={2} aria-hidden className={cn("size-3.5 transition-transform motion-reduce:transition-none", open && "rotate-90")} />
        Details
      </CollapsibleTrigger>
      <CollapsibleContent>
        {/* It scrolls, so the arrow keys have to reach it. */}
        <div tabIndex={0} className="mt-1.5 max-h-80 overflow-y-auto rounded-md border border-transparent bg-muted px-3 py-2 outline-none focus-visible:border-border-focus">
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
  const giveBack = useFocusBack();
  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (feedback.trim()) onSend(feedback);
  };
  return (
    <form onSubmit={submit} className="flex min-w-0 flex-col gap-2">
      <Textarea
        autoFocus
        dir="auto"
        aria-label="What should change? It goes back to the agent"
        placeholder={`Tell ${agentName} what to change`}
        value={feedback}
        maxLength={2000}
        disabled={busy}
        onChange={(event) => setFeedback(event.target.value)}
        className="max-h-48 min-h-16"
      />
      <Answers>
        <Button type="submit" shortcut={APPROVAL_SHORTCUTS.allow_once} loading={sending} disabled={busy || !feedback.trim()}>
          Send
        </Button>
        <Button
          type="button"
          variant="ghost"
          shortcut="escape"
          disabled={busy}
          onClick={(event) => {
            giveBack(event);
            onBack();
          }}
        >
          Back
        </Button>
      </Answers>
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
    <div className={className}>
      <OutcomeLine icon={icon} good={answer === "approved"} label={planLabel(approval.plan)} outcome={line}>
        {planHeadline(approval.plan) || "Plan"}
      </OutcomeLine>
    </div>
  );
}
