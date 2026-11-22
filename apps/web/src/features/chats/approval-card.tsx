import { useState, type FormEvent, type KeyboardEvent } from "react";
import { AgentTile } from "@otterflo/ui/components/agent-tile";
import { Avatar, AvatarFallback } from "@otterflo/ui/components/avatar";
import { Button } from "@otterflo/ui/components/button";
import { Card } from "@otterflo/ui/components/card";
import { Input } from "@otterflo/ui/components/input";
import { Kbd, useKbdPlatform } from "@otterflo/ui/components/kbd";
import {
  ArrowRight01Icon,
  CheckmarkSquare02Icon,
  Clock01Icon,
  HugeiconsIcon,
  MinusSignCircleIcon,
  Tick02Icon,
  UnavailableIcon,
  ViewIcon,
} from "@otterflo/ui/lib/icons";
import { matchesShortcut } from "@otterflo/ui/lib/shortcuts";
import { cn } from "@otterflo/ui/lib/utils";
import { initials } from "@/lib/api/use-workspace";
import { FileIcon } from "@/features/files/file-icon";
import { AgentLogo } from "./agent-logo";
import { approvalOutcome, approvalPlace, approvalPreview, approvalQuestion, isSandboxTool, toolName } from "./approval-text";
import { baseName, firstName, timeLeft } from "./format";
import { APPROVAL_SHORTCUTS } from "./keys";
import type { Approval, ApprovalDecision, PersonRef } from "./run-types";
import { useNow } from "./use-now";

/*
 * The approval card (W06): the agent stopped and asks. The person the run acts for answers with
 * Allow once (⌘↵), Always allow (⌥⌘↵) or Deny (⌘⌫, with an optional reason); everyone else sees
 * whom it waits for. A card the MCP server holds runs out at `expiresAt`. Once answered it folds
 * into one quiet line with the outcome.
 */

const FILE_TOOLS = new Set(["read_file", "write_file", "restore_version", "list_versions", "list_files", "search_files"]);
const TASK_TOOLS = new Set(["create_task", "update_task", "get_task", "list_tasks", "next_task"]);

function ToolMark({ approval, agentId }: { approval: Approval; agentId: string }) {
  const name = toolName(approval.tool);
  const path = typeof approval.input?.path === "string" ? approval.input.path : null;
  if (!isSandboxTool(approval.tool) && (FILE_TOOLS.has(name) || TASK_TOOLS.has(name))) {
    return (
      <span className="flex size-7 shrink-0 items-center justify-center rounded-[7px] border border-border bg-muted">
        {FILE_TOOLS.has(name) && path ? (
          <FileIcon name={baseName(path)} strokeWidth={1.5} className="size-4" />
        ) : (
          <HugeiconsIcon icon={CheckmarkSquare02Icon} strokeWidth={1.5} aria-hidden className="size-4 text-muted-foreground" />
        )}
      </span>
    );
  }
  return <AgentLogo agentId={agentId} size={28} builtIn="wand" />;
}

export function ApprovalCard({
  approval,
  agentId,
  agentName,
  viewerId,
  deciding,
  denying,
  onDenyingChange,
  onDecide,
}: {
  approval: Approval;
  agentId: string;
  agentName: string;
  viewerId: string;
  /** The answer on its way to the API. */
  deciding: ApprovalDecision | undefined;
  /** The reason field is open. */
  denying: boolean;
  onDenyingChange: (denying: boolean) => void;
  onDecide: (decision: ApprovalDecision, message?: string) => void;
}) {
  const [reason, setReason] = useState("");
  const platform = useKbdPlatform();
  const mine = approval.requestedFor.userId === viewerId;
  const now = useNow(1_000, Boolean(approval.expiresAt));
  const left = timeLeft(approval.expiresAt, now);
  const busy = deciding !== undefined;
  const preview = approvalPreview(approval);
  const place = approvalPlace(approval);

  const deny = (event?: FormEvent) => {
    event?.preventDefault();
    onDecide("deny", reason);
  };

  const onReasonKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    // ⌘⌫ again on an empty reason: deny without one.
    if (!reason && matchesShortcut(event.nativeEvent, APPROVAL_SHORTCUTS.deny, platform)) {
      event.preventDefault();
      onDecide("deny");
    }
  };

  return (
    <Card data-approval-card={approval.id} aria-label={approvalQuestion(approval.title)} className="gap-0 bg-background">
      <div className="flex flex-col gap-3 p-3.5">
        <div className="flex items-start gap-3">
          <ToolMark approval={approval} agentId={agentId} />
          <div className="flex min-w-0 flex-1 flex-col gap-1">
            <span className="text-sm font-semibold text-foreground">{approvalQuestion(approval.title)}</span>
            <span className="flex min-w-0 items-center gap-1.5 text-xs text-muted-foreground">
              <AgentTile size="xs" />
              <span className="truncate">{agentName}</span>
              <HugeiconsIcon icon={ArrowRight01Icon} strokeWidth={2} aria-hidden className="size-3 shrink-0" />
              <Avatar size="2xs" aria-hidden>
                <AvatarFallback>{initials(approval.requestedFor.name)}</AvatarFallback>
              </Avatar>
              <span className="shrink-0 font-medium text-foreground">
                {mine ? "your access" : `${firstName(approval.requestedFor.name)}'s access`}
              </span>
              {place ? (
                <>
                  <HugeiconsIcon icon={ArrowRight01Icon} strokeWidth={2} aria-hidden className="size-3 shrink-0" />
                  <span className="truncate">{place}</span>
                </>
              ) : null}
            </span>
          </div>
          {mine ? (
            <span
              className={cn(
                "flex h-5 shrink-0 items-center gap-1.25 text-xs",
                left && left.ms < 60_000 ? "text-warning" : "text-muted-foreground",
              )}
            >
              <HugeiconsIcon icon={left ? Clock01Icon : ViewIcon} strokeWidth={1.75} aria-hidden className="size-3.5" />
              {left ? `${left.label} left` : "Only you see this"}
            </span>
          ) : null}
        </div>
        {preview ? (
          <pre className="max-h-60 overflow-auto rounded-md border border-border bg-muted px-3 py-2.5 font-mono text-xs leading-[18px] whitespace-pre-wrap text-foreground">
            {preview}
          </pre>
        ) : approval.details ? (
          <p className="text-xs text-muted-foreground">{approval.details}</p>
        ) : null}
      </div>
      {!mine ? (
        <div className="flex items-center gap-1.5 px-3.5 pb-3.5 text-xs font-medium text-warning">
          <HugeiconsIcon icon={Clock01Icon} strokeWidth={1.75} aria-hidden className="size-3.5" />
          Waiting for {firstName(approval.requestedFor.name)}
        </div>
      ) : denying ? (
        <form onSubmit={deny} className="flex items-center gap-2 px-3.5 pb-3.5">
          <Input
            autoFocus
            aria-label="Why not? Optional, it goes back to the agent"
            placeholder={`Tell ${agentName} why (optional)`}
            value={reason}
            maxLength={2000}
            onChange={(event) => setReason(event.target.value)}
            onKeyDown={onReasonKeyDown}
            disabled={busy}
            className="h-7 min-w-0 flex-1"
          />
          <Button type="button" variant="ghost" shortcut="escape" disabled={busy} onClick={() => onDenyingChange(false)}>
            Cancel
          </Button>
          <Button type="submit" variant="destructive" loading={deciding === "deny"} disabled={busy && deciding !== "deny"}>
            Deny
            <Kbd aria-hidden variant="quiet" size="sm">
              ↵
            </Kbd>
          </Button>
        </form>
      ) : (
        <div className="flex items-center gap-2 px-3.5 pb-3.5">
          <Button variant="ghost" shortcut={APPROVAL_SHORTCUTS.deny} disabled={busy} onClick={() => onDenyingChange(true)}>
            Deny
          </Button>
          <span className="flex-1" />
          <Button
            variant="outline"
            shortcut={APPROVAL_SHORTCUTS.always_allow}
            loading={deciding === "always_allow"}
            disabled={busy && deciding !== "always_allow"}
            onClick={() => onDecide("always_allow")}
          >
            Always allow
          </Button>
          <Button
            shortcut={APPROVAL_SHORTCUTS.allow_once}
            loading={deciding === "allow_once"}
            disabled={busy && deciding !== "allow_once"}
            onClick={() => onDecide("allow_once")}
          >
            Allow once
          </Button>
        </div>
      )}
    </Card>
  );
}

/** An answered approval: one quiet line with how it ended. */
export function ApprovalOutcomeRow({
  approval,
  by,
  viewerId,
  expired = false,
}: {
  approval: Approval;
  by: PersonRef | null | undefined;
  viewerId: string;
  /** Its time ran out here, before the server said so. */
  expired?: boolean;
}) {
  const status = expired && approval.status === "pending" ? "expired" : approval.status;
  const icon =
    status === "allowed" ? Tick02Icon : status === "denied" ? UnavailableIcon : status === "expired" ? Clock01Icon : MinusSignCircleIcon;
  return (
    <div className="flex h-8 items-center gap-2.5 rounded-lg border border-border px-2.5" aria-label={approvalQuestion(approval.title)}>
      <HugeiconsIcon
        icon={icon}
        strokeWidth={1.75}
        aria-hidden
        className={cn("size-4 shrink-0", status === "allowed" ? "text-success" : "text-muted-foreground")}
      />
      <span className="min-w-0 flex-1 truncate text-sm text-foreground">{approvalQuestion(approval.title)}</span>
      <span className="max-w-[55%] shrink-0 truncate text-xs text-muted-foreground" title={approval.message ?? undefined}>
        {approvalOutcome({ ...approval, status }, by, viewerId)}
      </span>
    </div>
  );
}
