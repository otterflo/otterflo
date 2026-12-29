import { Button } from "@otterflo/ui/components/button";
import { ColorIcon } from "@otterflo/ui/components/color-icon";
import type { PartIcon } from "@otterflo/ui/components/icon-slot";
import { KeyTooltip } from "@otterflo/ui/components/tooltip";
import type { ColorIconName } from "@otterflo/ui/lib/color-icons";
import { Clock01Icon, HugeiconsIcon, LockKeyIcon, MinusSignCircleIcon, Tick02Icon, UnavailableIcon, type IconSvgElement } from "@otterflo/ui/lib/icons";
import { AgentLogo, type AgentLogoProps } from "@/lib/agents";
import { FileIcon } from "@/features/files/file-icon";
import { PluginApprovalCard } from "@/features/plugins/approval-card";
import { DecisionCard, DecisionOutcomeRow, isReadableDecision } from "@/features/swarms/decision-card";
import { readStartCard } from "@/features/swarms/parse";
import { ApprovalInput } from "./approval-input";
import { approvalNote, approvalOutcome, approvalQuestion, canAllow, changesRules, goesOut, offersAlwaysAllow, toolName, waitLine } from "./approval-text";
import { baseName, clockTime, firstName, timeLeft } from "./format";
import { PlaceList } from "./hidden-line";
import { hiddenPlaces } from "./hidden-text";
import { APPROVAL_SHORTCUTS, STOP_SHORTCUT } from "./keys";
import { PlanCard, PlanOutcomeRow } from "./plan-card";
import { isPlanCard } from "./plan-text";
import type { Approval, ApprovalDecision, PersonRef } from "./run-types";
import { useNow } from "./use-now";
import { Answers, DenyForm, OutcomeLine, TimeLeft, useYes, WaitingCard } from "./waiting-card";
import { NameText } from "./work-line";
import { approvalPath, titleParts } from "./work-lines";

/*
 * The approval card: the agent stopped and asks. The person the run acts for answers with
 * Allow once (⌘↵), Always allow (⌥⌘↵, never in a run in Ask) or Deny (⌘⌫, with an optional reason); everyone else sees
 * whom it waits for. A card the MCP server holds runs out at `expiresAt`. Once answered it folds
 * into one quiet line with the outcome.
 */

const FILE_TOOLS = new Set(["read_file", "write_file", "restore_version", "list_versions", "read", "write", "edit", "patch"]);

const ICONS: Readonly<Record<string, ColorIconName>> = {
  shell: "shell",
  bash: "shell",
  webfetch: "globe",
  websearch: "globe",
  create_task: "tasks",
  update_task: "tasks",
  create_routine: "routines",
  update_routine: "routines",
  git_push: "git",
  git_force_push: "git",
  use_secret: "secret",
  use_skill: "skill",
  save_skill: "skill",
  delete_skill: "skill",
  generate_image: "image",
  delete_chat: "chats",
  update_chat: "chats",
  change_plugin_rules: "plugins",
};

/** What a card asks about, as its icon: the file, the task, the app; else the agent that asks. */
export function approvalIcon(approval: Approval, agent: AgentLogoProps["agent"]): PartIcon {
  // A tool of an app can be called what one of Otterflo's is.
  if (goesOut(approval)) return <ColorIcon name="plugins" />;
  const name = toolName(approval.tool);
  const path = typeof approval.input?.path === "string" ? approval.input.path : null;
  if (path && FILE_TOOLS.has(name)) return <FileIcon name={baseName(path)} className="size-4" />;
  const icon = ICONS[name] ?? (name.startsWith("design_") ? "designs" : null);
  return icon ? <ColorIcon name={icon} /> : <AgentLogo agent={agent} size={16} />;
}

/** A start of agents says in its own words what a yes does, over the agents it lists. */
const saysItself = (approval: Approval): boolean => !goesOut(approval) && toolName(approval.tool) === "start_helpers" && readStartCard(approval) !== null;

export function ApprovalCard({
  approval,
  agent,
  agentName,
  viewerId,
  deciding,
  denying,
  onDenyingChange,
  onDecide,
  openPath,
  run = null,
}: {
  approval: Approval;
  /** The card's run, for its permission mode: a run in Ask never offers Always allow. */
  run?: { permissionMode?: string | null } | null;
  /** The agents list's entry (or at least the id): its logo marks a card that is about nothing else. */
  agent: AgentLogoProps["agent"];
  agentName: string;
  viewerId: string;
  /** The answer on its way to the API. */
  deciding: ApprovalDecision | undefined;
  /** The reason field is open. */
  denying: boolean;
  onDenyingChange: (denying: boolean) => void;
  /** `inputs`: a write card's edited calls (Edit the draft). `cancel`: a plan card's Cancel, which ends the run. */
  onDecide: (decision: ApprovalDecision, message?: string, inputs?: Array<Record<string, unknown> | null>, options?: { cancel?: boolean }) => void;
  /** Opens a picture an agent's question shows. */
  openPath?: (path: string) => void;
}) {
  // An agent asking with buttons, or to merge a pull request (features/swarms/decision-card.tsx).
  if (isReadableDecision(approval)) {
    return <DecisionCard approval={approval} agent={agent} agentName={agentName} viewerId={viewerId} deciding={deciding} onDecide={onDecide} onOpenPath={openPath} />;
  }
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
  // A write to an app account shows what goes out, with Send, Edit and Not now.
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
  const yes = useYes();
  const mine = approval.requestedFor.userId === viewerId;
  const now = useNow(1_000, Boolean(approval.expiresAt));
  const busy = deciding !== undefined;
  const allowable = canAllow(approval);
  const question = approvalQuestion(approval.title);
  // What agents may do from now on: its rules are its words, and a no needs no reason.
  const rules = changesRules(approval);
  const time = <TimeLeft left={timeLeft(approval.expiresAt, now)} title={waitLine(approval, agentName, now)} />;
  return (
    <WaitingCard
      approval={approval}
      viewerId={viewerId}
      icon={approvalIcon(approval, agent)}
      // The file it is about opens from its question.
      title={<NameText parts={titleParts(question, approvalPath(approval))} />}
      label={question}
      note={rules || saysItself(approval) ? null : approvalNote(approval)}
      goesOut={goesOut(approval)}
    >
      <ApprovalInput approval={approval} agentName={agentName} mine={mine} noted />
      {!mine ? null : denying ? (
        <DenyForm approvalId={approval.id} agentName={agentName} deciding={deciding} onCancel={() => onDenyingChange(false)} onDeny={(message) => onDecide("deny", message)} />
      ) : (
        <Answers left={time}>
          <Button
            {...yes}
            shortcut={APPROVAL_SHORTCUTS.allow_once}
            loading={deciding === "allow_once"}
            disabled={!allowable || (busy && deciding !== "allow_once")}
            onClick={() => onDecide("allow_once")}
          >
            {rules ? "Change it" : "Allow once"}
          </Button>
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
            variant="ghost"
            shortcut={APPROVAL_SHORTCUTS.deny}
            loading={rules && deciding === "deny"}
            disabled={busy && !(rules && deciding === "deny")}
            onClick={() => (rules ? onDecide("deny") : onDenyingChange(true))}
          >
            {rules ? "Leave it" : "Deny"}
          </Button>
        </Answers>
      )}
    </WaitingCard>
  );
}

/**
 * A card hidden from the very person it waits for: their access changed while the run went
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
  const places = hiddenPlaces(approval.sources, approval.dataSources, approval.plugins);
  const named = (kind: (typeof places)[number]["kind"]) => places.filter((place) => place.kind === kind).map((place) => place.name).join(" and ");
  const lost = named("folder")
    ? `You can't open ${named("folder")} anymore.`
    : named("dataSource")
      ? `You see less of ${named("dataSource")} than the agent read.`
      : named("plugin")
        ? `You can't use ${named("plugin")} anymore.`
        : "You can't open what it used anymore.";
  const says = `${agentName} is waiting for you`;
  return (
    <WaitingCard
      approval={approval}
      viewerId={approval.requestedFor.userId}
      icon={LockKeyIcon}
      title={says}
      label={says}
      note={`You can't see what it's asking, so you can't allow it. ${lost}`}
    >
      {denying ? (
        <DenyForm approvalId={approval.id} agentName={agentName} deciding={deciding} onCancel={() => onDenyingChange(false)} onDeny={(message) => onDecide("deny", message)} />
      ) : (
        <Answers>
          <Button variant="secondary" disabled aria-label="Allow once: you can't see what it asks">
            <HugeiconsIcon icon={LockKeyIcon} strokeWidth={2} data-icon="inline-start" className="size-3" />
            Allow once
          </Button>
          <Button variant="outline" shortcut={APPROVAL_SHORTCUTS.deny} disabled={deciding !== undefined} onClick={() => onDenyingChange(true)}>
            Deny
          </Button>
          {onStop ? (
            // ⌘. belongs to the chat's own Stop (in the composer), so the tooltip here is only a hint.
            <KeyTooltip keys={STOP_SHORTCUT}>
              <Button variant="ghost" loading={stopping} onClick={onStop} className="pl-2.25">
                <span aria-hidden className="size-[9px] shrink-0 rounded-[2px] bg-current" data-icon="inline-start" />
                Stop
              </Button>
            </KeyTooltip>
          ) : null}
        </Answers>
      )}
    </WaitingCard>
  );
}

const ENDED: Readonly<Record<string, IconSvgElement>> = { allowed: Tick02Icon, denied: UnavailableIcon, expired: Clock01Icon };

/**
 * A card hidden from the reader, waiting for someone else or answered: "Asked Alex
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
  const outcome =
    status === "pending"
      ? [`Waiting for ${asked}`, waited]
      : [approvalOutcome({ ...approval, status }, by, viewerId).replace(/ allowed once$/, " allowed it once"), approval.decidedAt ? clockTime(approval.decidedAt) : null];
  return (
    <div className="flex min-w-0 items-start gap-2 text-sm text-muted-foreground">
      <HugeiconsIcon icon={LockKeyIcon} strokeWidth={1.75} aria-hidden className="mt-0.5 size-4 shrink-0" />
      <span className="min-w-0 flex-1 wrap-anywhere">
        Asked {asked} before a step in {places.length ? <PlaceList places={places} /> : "a folder you can't open"} · {outcome.filter(Boolean).join(" · ")}
      </span>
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
  const question = approvalQuestion(approval.title);
  return (
    <OutcomeLine icon={ENDED[status] ?? MinusSignCircleIcon} good={status === "allowed"} label={question} outcome={approvalOutcome({ ...approval, status }, by, viewerId)}>
      <NameText parts={titleParts(question, approvalPath(approval))} />
    </OutcomeLine>
  );
}
