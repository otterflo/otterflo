import { useId, useState } from "react";
import { Button } from "@otterflo/ui/components/button";
import { Alert02Icon, HugeiconsIcon } from "@otterflo/ui/lib/icons";
import { cn } from "@otterflo/ui/lib/utils";
import { RoutineProposalCard } from "@/features/routines/proposal-card";
import { PROPOSAL_TOOLS, readProposal } from "@/features/routines/proposal";
import { readGitPush } from "@/features/github/format";
import { GitPushBody, isGitPush } from "@/features/github/push-body";
import { PluginPreviewBody } from "@/features/plugins/approval-card";
import { readStartCard } from "@/features/swarms/parse";
import { StartAgentsBody } from "@/features/swarms/start-card";
import { approvalInputText, inputWasCut, previewLines, toolName } from "./approval-text";
import type { Approval } from "./run-types";

/*
 * The request an approval holds (the chat's card, the Inbox): its first lines in a mono box, and
 * all of it on "Show full input". A routine an agent asks to create shows as the routine it
 * would make (features/routines/proposal-card.tsx). When the API had to cut the input short the card says so: the
 * person can't check all of it, so Allow is off and only Deny works.
 */
export function ApprovalInput({
  approval,
  agentName,
  mine,
  className,
}: {
  approval: Pick<Approval, "tool" | "input" | "details" | "inputTruncated"> & Partial<Pick<Approval, "id" | "requestedFor" | "plugin" | "start" | "estimate">>;
  agentName: string;
  /** The viewer answers this one: the note says what they can do. */
  mine: boolean;
  /** For the mono box, such as its background in the Inbox. */
  className?: string;
}) {
  const [expanded, setExpanded] = useState(false);
  const id = useId();
  const text = approvalInputText(approval);
  const preview = text ? previewLines(text) : null;
  // A routine an agent asks to create (W53): what it would make, not its raw input.
  const proposal = PROPOSAL_TOOLS.has(toolName(approval.tool)) && !inputWasCut(approval) ? readProposal(approval.input) : null;
  if (proposal && approval.requestedFor) return <RoutineProposalCard proposal={proposal} input={approval.input} requestedFor={approval.requestedFor} />;
  // A write to an app account (W125): what goes out, not raw JSON.
  if (approval.plugin) return <PluginPreviewBody plugin={approval.plugin} approvalId={approval.id ?? null} />;
  // A push to GitHub (W115a): the branch, its commits and the files they change, not raw JSON.
  const push = isGitPush(toolName(approval.tool)) ? readGitPush(approval.input) : null;
  if (push) return <GitPushBody push={push} />;
  // A start of agents (features/swarms): each run it would start, the estimate, and what it always asks about. A cut
  // input still shows the API's own reading of the call, never the cut call; Allow stays off.
  const start = toolName(approval.tool) === "start_helpers" ? readStartCard(inputWasCut(approval) ? { start: approval.start, estimate: approval.estimate } : approval) : null;
  if (start) return <StartAgentsBody card={start} cut={inputWasCut(approval) ? { mine, agentName } : null} />;
  return (
    <>
      {text && preview ? (
        <div className="flex flex-col items-start gap-1">
          <pre
            id={id}
            className={cn(
              "w-full overflow-auto rounded-md border border-border bg-muted px-3 py-2.5 font-mono text-xs leading-4.5 whitespace-pre-wrap text-foreground",
              expanded ? "max-h-[28rem]" : "max-h-60",
              className,
            )}
          >
            {expanded ? text : preview.text}
          </pre>
          {preview.more > 0 ? (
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
      ) : approval.details ? (
        <p className="text-xs text-muted-foreground">{approval.details}</p>
      ) : null}
      {!inputWasCut(approval) ? null : (
        <p className="flex items-start gap-1.5 text-xs text-warning">
          <HugeiconsIcon icon={Alert02Icon} strokeWidth={1.75} aria-hidden className="mt-0.5 size-3.5 shrink-0" />
          <span>
            {mine
              ? `Part of this input was cut, so you can't allow it. Deny it and ask ${agentName} to split it up.`
              : "Part of this input was cut, so it can't be allowed."}
          </span>
        </p>
      )}
    </>
  );
}
