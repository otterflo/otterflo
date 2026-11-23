import { useState, type FormEvent, type KeyboardEvent } from "react";
import { AgentTile } from "@otterflo/ui/components/agent-tile";
import { Avatar, AvatarFallback } from "@otterflo/ui/components/avatar";
import { Button } from "@otterflo/ui/components/button";
import { Card } from "@otterflo/ui/components/card";
import { Input } from "@otterflo/ui/components/input";
import { Kbd, ShortcutScope, useKbdPlatform } from "@otterflo/ui/components/kbd";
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
import { AgentLogo, type AgentLogoProps } from "@/lib/agents";
import { initials } from "@/lib/api/use-workspace";
import { FileIcon } from "@/features/files/file-icon";
import { ApprovalInput } from "./approval-input";
import { approvalOutcome, approvalPlace, approvalQuestion, canAllow, isSandboxTool, toolName } from "./approval-text";
import { baseName, firstName, timeLeft } from "./format";
import { HiddenLine } from "./hidden-line";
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

function ToolMark({ approval, agent }: { approval: Approval; agent: AgentLogoProps["agent"] }) {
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
  return <AgentLogo agent={agent} size={28} builtInMark="wand" />;
}

export function ApprovalCard({
  approval,
  agent,
  agentName,
  viewerId,
  deciding,
  denying,
  onDenyingChange,
  onDecide,
}: {
  approval: Approval;
  /** The agents list's entry (or at least the id): its logo marks tools that aren't a file's. */
  agent: AgentLogoProps["agent"];
  agentName: string;
  viewerId: string;
  /** The answer on its way to the API. */
  deciding: ApprovalDecision | undefined;
  /** The reason field is open. */
  denying: boolean;
  onDenyingChange: (denying: boolean) => void;
  onDecide: (decision: ApprovalDecision, message?: string) => void;
}) {
  const mine = approval.requestedFor.userId === viewerId;
  const now = useNow(1_000, Boolean(approval.expiresAt));
  const left = timeLeft(approval.expiresAt, now);
  const busy = deciding !== undefined;
  const allowable = canAllow(approval);
  const place = approvalPlace(approval);

  return (
    <Card data-approval-card={approval.id} aria-label={approvalQuestion(approval.title)} className="gap-0 bg-background">
      <div className="flex flex-col gap-3 p-3.5">
        <div className="flex items-start gap-3">
          <ToolMark approval={approval} agent={agent} />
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
        <ApprovalInput approval={approval} agentName={agentName} mine={mine} />
      </div>
      {!mine ? (
        <div className="flex items-center gap-1.5 px-3.5 pb-3.5 text-xs font-medium text-warning">
          <HugeiconsIcon icon={Clock01Icon} strokeWidth={1.75} aria-hidden className="size-3.5" />
          Waiting for {firstName(approval.requestedFor.name)}
        </div>
      ) : denying ? (
        <DenyForm
          agentName={agentName}
          deciding={deciding}
          onCancel={() => onDenyingChange(false)}
          onDeny={(message) => onDecide("deny", message)}
          className="px-3.5 pb-3.5"
        />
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
            disabled={!allowable || (busy && deciding !== "always_allow")}
            onClick={() => onDecide("always_allow")}
          >
            Always allow
          </Button>
          <Button
            shortcut={APPROVAL_SHORTCUTS.allow_once}
            loading={deciding === "allow_once"}
            disabled={!allowable || (busy && deciding !== "allow_once")}
            onClick={() => onDecide("allow_once")}
          >
            Allow once
          </Button>
        </div>
      )}
    </Card>
  );
}

/** The reason field Deny opens (W06). ⌘⌫ again on an empty reason denies without one. */
function DenyForm({
  agentName,
  deciding,
  onCancel,
  onDeny,
  className,
}: {
  agentName: string;
  deciding: ApprovalDecision | undefined;
  onCancel: () => void;
  onDeny: (message?: string) => void;
  className?: string;
}) {
  const [reason, setReason] = useState("");
  const platform = useKbdPlatform();
  const busy = deciding !== undefined;
  const submit = (event: FormEvent) => {
    event.preventDefault();
    onDeny(reason);
  };
  const onKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    if (!reason && matchesShortcut(event.nativeEvent, APPROVAL_SHORTCUTS.deny, platform)) {
      event.preventDefault();
      onDeny();
    }
  };
  return (
    <form onSubmit={submit} className={cn("flex items-center gap-2", className)}>
      <Input
        autoFocus
        aria-label="Why not? Optional, it goes back to the agent"
        placeholder={`Tell ${agentName} why (optional)`}
        value={reason}
        maxLength={2000}
        onChange={(event) => setReason(event.target.value)}
        onKeyDown={onKeyDown}
        disabled={busy}
        className="h-7 min-w-0 flex-1"
      />
      <Button type="button" variant="ghost" shortcut="escape" disabled={busy} onClick={onCancel}>
        Cancel
      </Button>
      <Button type="submit" variant="destructive" loading={deciding === "deny"} disabled={busy && deciding !== "deny"}>
        Deny
        <Kbd aria-hidden variant="quiet" size="sm">
          ↵
        </Kbd>
      </Button>
    </form>
  );
}

/**
 * A card hidden from the very person it waits for (their access changed while the run went on):
 * they can't see what it asks, so there's no Allow, but Deny (⌘⌫) and the run's Stop still work.
 * The minimal look until the hidden states have their board.
 */
export function HiddenApprovalCard({
  approval,
  agentName,
  deciding,
  denying,
  onDenyingChange,
  onDecide,
}: {
  approval: Approval;
  agentName: string;
  deciding: ApprovalDecision | undefined;
  denying: boolean;
  onDenyingChange: (denying: boolean) => void;
  onDecide: (decision: ApprovalDecision, message?: string) => void;
}) {
  return (
    <ShortcutScope data-approval-card={approval.id} aria-label="An approval you can't see" className="flex flex-col gap-2">
      <HiddenLine sources={approval.sources} />
      {denying ? (
        <DenyForm agentName={agentName} deciding={deciding} onCancel={() => onDenyingChange(false)} onDeny={(message) => onDecide("deny", message)} />
      ) : (
        <div className="flex items-center gap-2">
          <Button variant="ghost" shortcut={APPROVAL_SHORTCUTS.deny} disabled={deciding !== undefined} onClick={() => onDenyingChange(true)}>
            Deny
          </Button>
        </div>
      )}
    </ShortcutScope>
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
