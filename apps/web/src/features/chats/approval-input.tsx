import { useId, useState } from "react";
import { Button } from "@otterflo/ui/components/button";
import { ArrowRight02Icon, HugeiconsIcon } from "@otterflo/ui/lib/icons";
import { cn } from "@otterflo/ui/lib/utils";
import { RoutineProposalCard } from "@/features/routines/proposal-card";
import { PROPOSAL_TOOLS, readProposal } from "@/features/routines/proposal";
import { readGitPush } from "@/features/github/format";
import { GitPushBody, isGitPush } from "@/features/github/push-body";
import { readStartCard } from "@/features/swarms/parse";
import { StartAgentsBody } from "@/features/swarms/start-card";
import { approvalInputText, changesRules, goesOut, inputWasCut, previewLines, ruleChanges, toolName } from "./approval-text";
import type { Approval } from "./run-types";
import { CardNote, useOnCardPage } from "./waiting-card";

/*
 * The request an approval holds (the chat's card, the Inbox): its first lines in a mono box, and
 * all of it on "Show full input", or at once where the card has a page of its own. A routine an
 * agent asks to create shows as the routine it would make (features/routines/proposal-card.tsx).
 * When the API had to cut the input short the card says so: the person can't check all of it, so
 * Allow is off and only Deny works.
 */
export function ApprovalInput({
  approval,
  agentName,
  mine,
  whole = goesOut(approval),
  noted = false,
  className,
}: {
  approval: Pick<Approval, "tool" | "input" | "details" | "inputTruncated"> & Partial<Pick<Approval, "id" | "requestedFor" | "plugin" | "start" | "estimate">>;
  agentName: string;
  /** The viewer answers this one: the note says what they can do. */
  mine: boolean;
  /** It goes out through an app: every field of it shows, whatever the tool is called (`approvalInputText`). */
  whole?: boolean;
  /** The card around it says what a yes does already (`approvalNote`). */
  noted?: boolean;
  /** For the mono box, such as its background in the Inbox. */
  className?: string;
}) {
  const [opened, setExpanded] = useState(false);
  const page = useOnCardPage();
  const expanded = opened || page;
  const id = useId();
  const text = approvalInputText(approval, whole);
  const preview = text ? previewLines(text) : null;
  // More for agents with an app account: each rule, from what to what.
  if (changesRules(approval) && approval.details) return <RuleChanges details={approval.details} />;
  // What is drawn below is Otterflo's own: a tool of an app can be called the same.
  const name = whole ? "" : toolName(approval.tool);
  // A routine an agent asks to create: what it would make, not its raw input.
  const proposal = PROPOSAL_TOOLS.has(name) && !inputWasCut(approval) ? readProposal(approval.input) : null;
  if (proposal && approval.requestedFor) return <RoutineProposalCard proposal={proposal} input={approval.input} requestedFor={approval.requestedFor} />;
  // A push to GitHub (W115a): the branch, its commits and the files they change, not raw JSON.
  const push = isGitPush(name) ? readGitPush(approval.input) : null;
  if (push) return <GitPushBody push={push} />;
  // A start of agents (features/swarms): each run it would start, the estimate, and what it always asks about. A cut
  // input still shows the API's own reading of the call, never the cut call; Allow stays off.
  const start = name === "start_helpers" ? readStartCard(inputWasCut(approval) ? { start: approval.start, estimate: approval.estimate } : approval) : null;
  if (start) return <StartAgentsBody card={start} cut={inputWasCut(approval) ? { mine, agentName } : null} />;
  return (
    <>
      {text && preview ? (
        <div className="flex min-w-0 flex-col items-start gap-1">
          <pre
            id={id}
            dir="auto"
            // Once it scrolls, the arrow keys have to reach it.
            tabIndex={expanded && !page ? 0 : undefined}
            className={cn(
              "w-full overflow-auto rounded-md border border-transparent bg-muted px-3 py-2.5 font-mono text-[12px] leading-4.5 wrap-anywhere whitespace-pre-wrap text-foreground outline-none focus-visible:border-border-focus",
              page ? null : expanded ? "max-h-[28rem]" : "max-h-60",
              className,
            )}
          >
            {expanded ? text : preview.text}
          </pre>
          {preview.more > 0 && !page ? (
            <Button
              variant="link"
              size="sm"
              aria-expanded={expanded}
              aria-controls={id}
              onClick={() => setExpanded((value) => !value)}
              className="h-5 px-0 text-xs"
            >
              {expanded ? "Show less" : "Show full input"}
            </Button>
          ) : null}
        </div>
      ) : approval.details && !noted ? (
        <p dir="auto" className="text-left text-xs wrap-anywhere text-muted-foreground">
          {approval.details}
        </p>
      ) : null}
      {inputWasCut(approval) ? (
        <CardNote>
          {mine ? `Part of this input was cut, so you can't allow it. Deny it and ask ${agentName} to split it up.` : "Part of this input was cut, so it can't be allowed."}
        </CardNote>
      ) : null}
    </>
  );
}

/** What agents may do with an app account, rule by rule: what it is now, and what it would be. */
function RuleChanges({ details }: { details: string }) {
  const { rules, rest } = ruleChanges(details);
  return (
    <div className="flex min-w-0 flex-col gap-2">
      {rules.length ? (
        <ul aria-label="What would change" className="flex min-w-0 flex-col rounded-md bg-muted px-3 py-1">
          {rules.map(({ label, from, to }, index) => (
            <li key={index} className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-0.5 py-1.5 text-sm">
              <span className="min-w-0 flex-[1_1_120px] wrap-anywhere text-foreground">{label}</span>
              <span className="flex min-w-0 items-center gap-1.5">
                <span className="text-muted-foreground">{from}</span>
                <HugeiconsIcon icon={ArrowRight02Icon} strokeWidth={1.75} aria-hidden className="size-3.5 shrink-0 text-muted-foreground" />
                <span className="sr-only">becomes</span>
                <span className="text-foreground">{to}</span>
              </span>
            </li>
          ))}
        </ul>
      ) : null}
      {rest.map((line, index) => (
        <p key={index} className="text-xs wrap-anywhere text-muted-foreground">
          {line}
        </p>
      ))}
    </div>
  );
}
