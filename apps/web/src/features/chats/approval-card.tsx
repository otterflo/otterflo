import { useState, type FormEvent, type KeyboardEvent } from "react";
import { AgentTile } from "@otterflo/ui/components/agent-tile";
import { KeyTooltip } from "@otterflo/ui/components/tooltip";
import { Avatar, AvatarFallback } from "@otterflo/ui/components/avatar";
import { Button } from "@otterflo/ui/components/button";
import { Card } from "@otterflo/ui/components/card";
import { Input } from "@otterflo/ui/components/input";
import { ShortcutScope, useKbdPlatform } from "@otterflo/ui/components/kbd";
import {
  ArrowRight01Icon,
  CheckmarkSquare02Icon,
  Clock01Icon,
  HugeiconsIcon,
  LockKeyIcon,
  MinusSignCircleIcon,
  SecurityLockIcon,
  Shield01Icon,
  Tick02Icon,
  UnavailableIcon,
  ViewIcon,
} from "@otterflo/ui/lib/icons";
import { formatShortcut, matchesShortcut } from "@otterflo/ui/lib/shortcuts";
import { cn } from "@otterflo/ui/lib/utils";
import { AgentLogo, type AgentLogoProps } from "@/lib/agents";
import { initials } from "@/lib/api/use-workspace";
import { FileIcon } from "@/features/files/file-icon";
import { PluginApprovalCard } from "@/features/plugins/approval-card";
import { DecisionCard, DecisionOutcomeRow, isReadableDecision } from "@/features/swarms/decision-card";
import { ApprovalInput } from "./approval-input";
import { approvalOutcome, approvalPlace, approvalQuestion, canAllow, goesOut, isSandboxTool, offersAlwaysAllow, toolName } from "./approval-text";
import { baseName, clockTime, firstName, timeLeft } from "./format";
import { PlaceList, PlaceMark } from "./hidden-line";
import { hiddenPlaces } from "./hidden-text";
import { APPROVAL_SHORTCUTS, STOP_SHORTCUT } from "./keys";
import { PlanCard, PlanOutcomeRow } from "./plan-card";
import { isPlanCard } from "./plan-text";
import type { Approval, ApprovalDecision, PersonRef } from "./run-types";
import { useNow } from "./use-now";
import { NameText } from "./work-line";
import { approvalPath, titleParts } from "./work-lines";

/*
 * The approval card (W06): the agent stopped and asks. The person the run acts for answers with
 * Allow once (⌘↵), Always allow (⌥⌘↵, never in a run in Ask) or Deny (⌘⌫, with an optional reason); everyone else sees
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
  return <AgentLogo agent={agent} size={28} builtInMark="sparkle" />;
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
  run = null,
}: {
  approval: Approval;
  /** The card's run, for its permission mode: a run in Ask never offers Always allow. */
  run?: { permissionMode?: string | null } | null;
  /** The agents list's entry (or at least the id): its logo marks tools that aren't a file's. */
  agent: AgentLogoProps["agent"];
  agentName: string;
  viewerId: string;
  /** The answer on its way to the API. */
  deciding: ApprovalDecision | undefined;
  /** The reason field is open. */
  denying: boolean;
  onDenyingChange: (denying: boolean) => void;
  /** `inputs`: a write card's edited calls (W125's Edit the draft). `cancel`: a plan card's Cancel, which ends the run. */
  onDecide: (decision: ApprovalDecision, message?: string, inputs?: Array<Record<string, unknown> | null>, options?: { cancel?: boolean }) => void;
}) {
  // An agent asking with buttons, or to merge a pull request (features/swarms/decision-card.tsx).
  if (isReadableDecision(approval)) return <DecisionCard approval={approval} agent={agent} agentName={agentName} viewerId={viewerId} deciding={deciding} onDecide={onDecide} />;
  // A plan from a run started plan first: Approve plan, Change plan or Cancel (./plan-card.tsx). Its field for changes opens as Deny's does.
  if (isPlanCard(approval)) {
    return (
      <PlanCard
        approval={approval}
        agentName={agentName}
        viewerId={viewerId}
        deciding={deciding}
        changing={denying}
        onChangingChange={onDenyingChange}
        onDecide={(decision, message, options) => onDecide(decision, message, undefined, options)}
      />
    );
  }
  // A write to an app account shows what goes out, with Send, Edit and Not now (W125).
  if (approval.plugin) {
    return (
      <PluginApprovalCard
        approval={{ ...approval, plugin: approval.plugin }}
        agentName={agentName}
        viewerId={viewerId}
        deciding={deciding}
        onDecide={(decision, inputs) => onDecide(decision, undefined, inputs)}
      />
    );
  }
  return (
    <ToolApprovalCard
      approval={approval}
      agent={agent}
      agentName={agentName}
      viewerId={viewerId}
      deciding={deciding}
      denying={denying}
      onDenyingChange={onDenyingChange}
      onDecide={onDecide}
      alwaysAllow={offersAlwaysAllow(approval, run)}
    />
  );
}

function ToolApprovalCard({
  approval,
  agent,
  agentName,
  viewerId,
  deciding,
  denying,
  onDenyingChange,
  onDecide,
  alwaysAllow,
}: {
  approval: Approval;
  /** Always allow is offered (`offersAlwaysAllow`): not on a run in Ask, nor on a card that asks every time. */
  alwaysAllow: boolean;
  agent: AgentLogoProps["agent"];
  agentName: string;
  viewerId: string;
  deciding: ApprovalDecision | undefined;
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
  // Then only keys inside it answer it, so a click on it puts the focus there.
  const out = goesOut(approval);

  return (
    // It stands on its own while it waits, in amber, the color for "needs you" (the chat flow).
    <Card tabIndex={out ? -1 : undefined} data-approval-card={approval.id} data-goes-out={out || undefined} aria-label={approvalQuestion(approval.title)} className="gap-0 border-warning/55 bg-background">
      <div className="flex flex-col gap-3 p-3.5">
        <div className="flex items-start gap-3">
          <ToolMark approval={approval} agent={agent} />
          <div className="flex min-w-0 flex-1 flex-col gap-1">
            <span className="text-sm font-semibold text-foreground">
              {/* The file it is about opens from its question. */}
              <NameText parts={titleParts(approvalQuestion(approval.title), approvalPath(approval))} />
            </span>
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
          {alwaysAllow ? (
            <Button
              variant="outline"
              shortcut={APPROVAL_SHORTCUTS.always_allow}
              loading={deciding === "always_allow"}
              disabled={!allowable || (busy && deciding !== "always_allow")}
              onClick={() => onDecide("always_allow")}
            >
              Always allow
            </Button>
          ) : null}
          <Button
            shortcut={APPROVAL_SHORTCUTS.allow_once}
                showShortcut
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
    // Held down, the ⌘⌫ that opened this field would deny before a word is typed.
    if (!reason && !event.repeat && matchesShortcut(event.nativeEvent, APPROVAL_SHORTCUTS.deny, platform)) {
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
      <KeyTooltip keys="enter">
        <Button type="submit" variant="destructive" loading={deciding === "deny"} disabled={busy && deciding !== "deny"}>
          Deny
        </Button>
      </KeyTooltip>
    </form>
  );
}

/**
 * A card hidden from the very person it waits for (W28): their access changed while the run went
 * on, so they can't see what it asks. There's no Allow (it shows off, locked), but Deny (⌘⌫) and
 * the run's Stop (⌘.) still work.
 */
export function HiddenApprovalCard({
  approval,
  agentName,
  deciding,
  denying,
  onDenyingChange,
  onDecide,
  onStop,
  stopping = false,
}: {
  approval: Approval;
  agentName: string;
  deciding: ApprovalDecision | undefined;
  denying: boolean;
  onDenyingChange: (denying: boolean) => void;
  onDecide: (decision: ApprovalDecision, message?: string) => void;
  /** Stops the run, when the card shows Stop (the run's own Stop sits in the composer too). */
  onStop?: () => void;
  stopping?: boolean;
}) {
  const platform = useKbdPlatform();
  const places = hiddenPlaces(approval.sources, approval.dataSources, approval.plugins);
  const first = places[0] ?? null;
  const folders = places.filter((place) => place.kind === "folder").map((place) => place.name);
  const dataSources = places.filter((place) => place.kind === "dataSource").map((place) => place.name);
  const plugins = places.filter((place) => place.kind === "plugin").map((place) => place.name);
  const lost = folders.length
    ? { lead: `You can't open ${folders.join(" and ")}`, tail: "any more" }
    : dataSources.length
      ? { lead: `You see less of ${dataSources.join(" and ")}`, tail: "than the agent read" }
      : plugins.length
        ? { lead: `You can't use ${plugins.join(" and ")}`, tail: "any more" }
        : { lead: "You can't open what it used", tail: "any more" };
  return (
    <ShortcutScope
      data-approval-card={approval.id}
      aria-label={`${agentName} is waiting for you`}
      className="flex flex-col rounded-xl border border-border bg-background"
    >
      <div className="flex flex-col gap-3 p-3.5">
        <div className="flex items-start gap-3">
          <span className="flex size-7 shrink-0 items-center justify-center rounded-[7px] border border-border bg-muted">
            <HugeiconsIcon icon={SecurityLockIcon} strokeWidth={1.75} aria-hidden className="size-4 text-foreground" />
          </span>
          <div className="flex min-w-0 flex-1 flex-col gap-0.5">
            <span className="text-sm font-semibold text-foreground">{agentName} is waiting for you</span>
            <span className="text-xs text-muted-foreground">You can't see what it's asking, so you can't allow it.</span>
          </div>
        </div>
        <div className="flex min-w-0 items-center gap-2.5 pl-10">
          <span className="flex shrink-0 items-center gap-0.75" aria-hidden>
            <Avatar size="xs">
              <AvatarFallback>{initials(approval.requestedFor.name)}</AvatarFallback>
            </Avatar>
            <span className="h-px w-1.5 bg-border-focus" />
            <span className="flex size-4.5 items-center justify-center rounded-full bg-warning/12">
              <HugeiconsIcon icon={LockKeyIcon} strokeWidth={2.25} className="size-[11px] text-warning" />
            </span>
            <span className="h-px w-1.5 bg-border-focus" />
            {first ? <PlaceMark place={first} size={20} /> : null}
          </span>
          <span className="truncate text-sm font-medium text-foreground">{lost.lead}</span>
          <span className="shrink-0 text-xs text-muted-foreground">{lost.tail}</span>
        </div>
      </div>
      {denying ? (
        <DenyForm
          agentName={agentName}
          deciding={deciding}
          onCancel={() => onDenyingChange(false)}
          onDeny={(message) => onDecide("deny", message)}
          className="px-3.5 pb-3.5"
        />
      ) : (
        <div className="flex items-center gap-2 px-3.5 pb-3.5">
          <Button variant="ghost" shortcut={APPROVAL_SHORTCUTS.deny} disabled={deciding !== undefined} onClick={() => onDenyingChange(true)}>
            Deny
          </Button>
          <span className="flex-1" />
          {onStop ? (
            // ⌘. belongs to the chat's own Stop (in the composer), so the tooltip here is only a hint.
            <KeyTooltip keys={STOP_SHORTCUT}>
              <Button variant="outline" loading={stopping} onClick={onStop} className="pl-2.25">
                <span aria-hidden className="size-[9px] shrink-0 rounded-[2px] bg-current" data-icon="inline-start" />
                Stop
              </Button>
            </KeyTooltip>
          ) : null}
          <Button variant="secondary" disabled aria-label="Allow once: you can't see what it asks">
            <HugeiconsIcon icon={LockKeyIcon} strokeWidth={2} data-icon="inline-start" className="size-3" />
            Allow once
          </Button>
        </div>
      )}
    </ShortcutScope>
  );
}

/**
 * A card hidden from the reader, waiting for someone else or answered (W28, W31): "Asked Alex
 * before a step in [Customer data]", then whom it waits for or how it ended. Never what it asked.
 */
export function HiddenApprovalRow({
  approval,
  by,
  viewerId,
  expired = false,
}: {
  approval: Approval;
  by: PersonRef | null | undefined;
  viewerId: string;
  expired?: boolean;
}) {
  const now = useNow(30_000, approval.status === "pending");
  const places = hiddenPlaces(approval.sources, approval.dataSources, approval.plugins);
  const status = expired && approval.status === "pending" ? "expired" : approval.status;
  const asked = approval.requestedFor.userId === viewerId ? "you" : firstName(approval.requestedFor.name);
  const waitedMs = approval.createdAt ? now - Date.parse(approval.createdAt) : Number.NaN;
  const waited = Number.isFinite(waitedMs) && waitedMs >= 60_000 ? `${Math.floor(waitedMs / 60_000)} min` : null;
  const icon = status === "allowed" ? Tick02Icon : status === "denied" ? UnavailableIcon : status === "expired" ? Clock01Icon : MinusSignCircleIcon;
  return (
    <div className="flex min-h-10 items-center gap-2.5 rounded-lg border border-border py-1.5 pr-3 pl-2.5">
      <HugeiconsIcon icon={Shield01Icon} strokeWidth={1.75} aria-hidden className="size-4 shrink-0 text-muted-foreground" />
      <span className="flex min-w-0 flex-1 flex-wrap items-center gap-x-1.5 gap-y-0.5 text-sm">
        <span className="shrink-0 text-muted-foreground">Asked {asked} before a step in</span>
        {places.length ? <PlaceList places={places} /> : <span className="text-muted-foreground">a folder you can't open</span>}
      </span>
      {status === "pending" ? (
        <span className="flex shrink-0 items-center gap-1.5 text-xs">
          <HugeiconsIcon icon={Clock01Icon} strokeWidth={1.75} aria-hidden className="size-3.5 text-warning" />
          <span className="font-medium text-warning">Waiting for {asked}</span>
          {waited ? <span className="text-muted-foreground">{waited}</span> : null}
        </span>
      ) : (
        <span className="flex max-w-[45%] shrink-0 items-center gap-1.5 text-xs">
          <HugeiconsIcon
            icon={icon}
            strokeWidth={2}
            aria-hidden
            className={cn("size-3.5 shrink-0", status === "allowed" ? "text-success" : "text-muted-foreground")}
          />
          <span className="truncate text-foreground" title={approval.message ?? undefined}>
            {approvalOutcome({ ...approval, status }, by, viewerId).replace(/ allowed once$/, " allowed it once")}
          </span>
          {approval.decidedAt ? <span className="shrink-0 text-muted-foreground">{clockTime(approval.decidedAt)}</span> : null}
        </span>
      )}
    </div>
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
  if (isReadableDecision(approval)) return <DecisionOutcomeRow approval={{ ...approval, status }} by={by} viewerId={viewerId} />;
  if (isPlanCard(approval)) return <PlanOutcomeRow approval={{ ...approval, status }} />;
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
      <span className="min-w-0 flex-1 truncate text-sm text-foreground">
        <NameText parts={titleParts(approvalQuestion(approval.title), approvalPath(approval))} />
      </span>
      <span className="max-w-[55%] shrink-0 truncate text-xs text-muted-foreground" title={approval.message ?? undefined}>
        {approvalOutcome({ ...approval, status }, by, viewerId)}
      </span>
    </div>
  );
}
