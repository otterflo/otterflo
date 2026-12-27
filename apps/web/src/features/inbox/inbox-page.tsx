import { useQueryClient } from "@tanstack/react-query";
import { useNavigate, useSearch } from "@tanstack/react-router";
import { Fragment, useEffect, useLayoutEffect, useMemo, useRef, useState, type FormEvent, type KeyboardEvent as ReactKeyboardEvent, type MouseEvent as ReactMouseEvent, type ReactNode } from "react";
import { Button } from "@otterflo/ui/components/button";
import { KeyTooltip } from "@otterflo/ui/components/tooltip";
import { Input } from "@otterflo/ui/components/input";
import { ShortcutScope, useKbdPlatform } from "@otterflo/ui/components/kbd";
import { toast } from "@otterflo/ui/components/sonner";
import {
  Alert02Icon,
  ArrowRight01Icon,
  CheckmarkCircle02Icon,
  Clock01Icon,
  HugeiconsIcon,
  AgentSparkleIcon,
  Message01Icon,
  Tick02Icon,
  TickDouble02Icon,
  UnavailableIcon,
  Undo02Icon,
} from "@otterflo/ui/lib/icons";
import { isEditableTarget, matchesShortcut } from "@otterflo/ui/lib/shortcuts";
import { cn } from "@otterflo/ui/lib/utils";
import { AgentLogo } from "@/lib/agents";
import { useActiveWorkspace } from "@/lib/api/use-workspace";
import { useOpenItem } from "@/shell/use-open-item";
import { chatKeys, chatsApi } from "@/features/chats/api";
import { ApprovalInput } from "@/features/chats/approval-input";
import { approvalLabel, approvalOutcome, approvalPlace, canAllow, hearsWhy, offersAlwaysAllow, waitLine } from "@/features/chats/approval-text";
import { clockTime, isToday, plural, timeAgo } from "@/features/chats/format";
import { APPROVAL_SHORTCUTS } from "@/features/chats/keys";
import { InboxPlanItem } from "@/features/chats/plan-card";
import { isPlanCard } from "@/features/chats/plan-text";
import type { Approval, ApprovalDecision } from "@/features/chats/run-types";
import { useNow } from "@/features/chats/use-now";
import { openRunSheet } from "@/features/runs/run-sheet-store";
import { AccessListItem, isAccessItem, type AccessItem } from "./access-rows";
import { reviewOutcomeParts, type InboxReview } from "./api";
import { useRegisteredRows, type RegisteredRow } from "./row-registry";
import { answersUnread, clickedUnread, inboxKeyAction, mergeNewestFirst, moveSelection, selectionAfter } from "./rows";
import { matchesFilter, type InboxFilter, type InboxSearch } from "./search";
import { JUST_YOU, matchesTeam, useInboxTeamContext } from "./teams";
import { useInboxItems, type InboxItem } from "./use-inbox";
import { inLeadGroup } from "@/features/swarms/group";
import { isReadableDecision } from "@/features/swarms/decision-card";
import { InboxDecisionItem } from "@/features/swarms/inbox-rows";
import { InboxReviewAll } from "@/features/swarms/review-all";
import { WindowControlsSlot, windowDragRegion, useLeadingPadding } from "@/shell/window-chrome";
import { LeadingPanelToggle } from "@/shell/side-panel-header";

/*
 * The Inbox (W24): what agents need from the person, newest first. "Needs you" holds pending
 * approvals, tasks they started that wait in review, requests for access, and the rows other
 * features register (./rows.ts: budgets and requests to go over them), all in one list by time;
 * the selected row opens up, and its keys answer it (⌘↵ Allow once, ⌥⌘↵ Always allow, ⌘⌫ Deny)
 * or mark it done; J and K (or ↓ ↑) move through every kind, and ↵ opens where a row leads.
 * "Handled today" lists what they answered. Filters and agents sit in the side panel
 * (./side-panel.tsx). This module loads when the page is first opened (./activity.tsx).
 */

/** A row of the Inbox's list: one of its own items, or a row another feature registered. */
type Listed = { key: string; at: string } & ({ own: InboxItem; registered?: undefined } | { own?: undefined; registered: RegisteredRow });

const ownRow = (item: InboxItem): Listed => ({ key: item.key, at: item.at, own: item });
const registeredRow = (row: RegisteredRow): Listed => ({ key: row.key, at: row.at, registered: row });

export function InboxPage() {
  const leadingPadding = useLeadingPadding(16);
  const search = useSearch({ strict: false }) as InboxSearch;
  const navigate = useNavigate();
  const opener = useOpenItem();
  const queryClient = useQueryClient();
  const { me, workspace } = useActiveWorkspace();
  const filter: InboxFilter = search.show ?? "all";
  const inbox = useInboxItems({ handled: filter === "done" ? "all" : "today", live: true, details: true });
  const platform = useKbdPlatform();
  // Rows other features register (./row-registry.ts): they come from no agent, so they show
  // under All and Done, never under a filter of agents' items or an agent.
  const registered = useRegisteredRows({ handled: filter === "done" ? "all" : "today", live: true });
  // A kind with a "From" entry of its own (Routines) shows there too.
  const fromKind = (row: RegisteredRow) => !search.from || row.kind.from?.id === search.from;
  // A teamspace's items (`?team=`, the side panel's Teamspaces): registered rows have none, so they stay out.
  const teamContext = useInboxTeamContext();
  const inTeam = (item: InboxItem) => matchesTeam(item, search.team, teamContext);
  const teamLabel = search.team === JUST_YOU ? "Just you" : search.team ? (teamContext.teams.find((team) => team.id === search.team)?.name ?? null) : null;
  const registeredNeedsYou = filter === "all" && !search.team ? registered.needsYou.filter(fromKind) : [];
  const registeredHandled = (filter === "all" || filter === "done") && !search.team ? registered.handled.filter((row) => fromKind(row) && (filter === "done" || isToday(row.at))) : [];

  // Under All, an agent's card sits in its lead's group (features/swarms/inbox-rows.tsx); filters list it on its own.
  const grouped = (item: InboxItem) => filter === "all" && !search.from && !search.team && item.kind === "approval" && inLeadGroup(item.approval);
  const ownNeedsYou = inbox.needsYou.filter((item) => filter !== "done" && matchesFilter(item, filter, search.from) && inTeam(item) && !grouped(item));
  const ownHandled = inbox.handled.filter((item) => matchesFilter(item, "all", search.from) && inTeam(item) && (filter === "done" || isToday(item.at)));
  const showHandled = inbox.historyAvailable && (filter === "all" || filter === "done");
  // One list by time, whatever kind each row is.
  const needsYou = useMemo(
    () => mergeNewestFirst(ownNeedsYou.map(ownRow), registeredNeedsYou.map(registeredRow)),
    [ownNeedsYou, registeredNeedsYou],
  );
  const handled = useMemo(() => mergeNewestFirst(ownHandled.map(ownRow), registeredHandled.map(registeredRow)), [ownHandled, registeredHandled]);
  const rows = useMemo(() => [...needsYou, ...(showHandled ? handled : [])], [needsYou, handled, showHandled]);

  // A notification about a lead's agents opens its group (features/swarms/notify.ts).
  const [selectedKey, setSelectedKey] = useState<string | null>(search.lead ? `agents:${search.lead}` : null);
  useEffect(() => {
    if (search.lead) setSelectedKey(`agents:${search.lead}`);
  }, [search.lead]);
  const [denying, setDenying] = useState<string | null>(null);
  const [deciding, setDeciding] = useState<Record<string, ApprovalDecision>>({});
  const selected = rows.find((row) => row.key === selectedKey) ?? needsYou[0] ?? null;
  const listRef = useRef<HTMLDivElement>(null);

  // The next row opens by itself once one is answered, or leaves on a refresh: its keys and buttons
  // wait until there was time to read it. A row the person picked (`picked`) answers at once.
  const pageRef = useRef<HTMLDivElement>(null);
  const picked = useRef<string | null>(null);
  const openedAt = useRef<number | null>(0);
  const openKey = selected?.key ?? null;
  useLayoutEffect(() => {
    openedAt.current = openKey === picked.current ? null : performance.now();
    picked.current = null;
  }, [openKey]);
  useEffect(() => {
    // Ahead of the row's own buttons, which listen on the page and on the document.
    const guard = (event: KeyboardEvent) => {
      const target = event.target as Node | null;
      const here = target === document.body || target === document.documentElement || pageRef.current?.contains(target);
      if (!here || !answersUnread(event, openedAt.current, platform)) return;
      event.preventDefault();
      event.stopPropagation();
    };
    document.addEventListener("keydown", guard, true);
    return () => document.removeEventListener("keydown", guard, true);
  }, [platform]);
  const onClickCapture = (event: ReactMouseEvent<HTMLElement>) => {
    const row = (event.target as Element).closest('[data-slot="button"]')?.closest<HTMLElement>("[data-inbox-key]");
    if (!row || !clickedUnread(event.nativeEvent, row.dataset.inboxKey === openKey ? openedAt.current : null)) return;
    event.preventDefault();
    event.stopPropagation();
  };

  useEffect(() => {
    if (!selected) return;
    listRef.current?.querySelector(`[data-inbox-key="${CSS.escape(selected.key)}"]`)?.scrollIntoView({ block: "nearest" });
  }, [selected]);

  const move = (delta: number) => {
    const next = moveSelection(rows, selected?.key ?? null, delta);
    if (next) {
      picked.current = next;
      setSelectedKey(next);
      setDenying(null);
    }
  };

  /** A row left Needs you: the next waiting one takes the selection. */
  const answered = (key: string) => {
    setSelectedKey(selectionAfter(needsYou, key));
    setDenying(null);
  };

  // A task's review opens the task (W18); a chat run's, or an approval, opens where it ran; a
  // request for access, its chat; another feature's row, where its kind says.
  // Each opens where it opens from the Inbox (shell/open-item.ts): in its own activity.
  const open = (row: Listed) => {
    if (row.registered) {
      row.registered.kind.open?.(row.registered.item, navigate, opener.open);
      return;
    }
    const item = row.own;
    if (isAccessItem(item)) {
      opener.open({ kind: "chat", chat: item.entry.chat });
      return;
    }
    // A fix run has no chat or task: it opens in the run sheet.
    if (item.kind === "review" && item.review.kind === "fix") {
      openRunSheet({ runId: item.review.runId, ...(item.context?.title ? { title: item.context.title } : {}), ...(item.review.path ? { path: item.review.path } : {}) });
      return;
    }
    const from = item.kind === "review" ? item.review : item.approval.run;
    if (from?.taskId) opener.open({ kind: "task", id: from.taskId });
    else if (from?.chatId) opener.open({ kind: "chat", chat: { id: from.chatId } });
  };

  // `cancel`: a plan card's Cancel, which ends the run (features/chats/plan-card.tsx).
  const decide = async (approval: Approval, decision: ApprovalDecision, message?: string, options?: { cancel?: boolean }) => {
    setDeciding((previous) => ({ ...previous, [approval.id]: decision }));
    try {
      await chatsApi.decideApproval(approval.id, decision, message, undefined, options);
      // The next waiting item takes the selection.
      answered(`approval:${approval.id}`);
    } catch (error) {
      toast.error("Couldn't answer", { description: error instanceof Error ? error.message : undefined });
    } finally {
      setDeciding((previous) => {
        const next = { ...previous };
        delete next[approval.id];
        return next;
      });
      // Pending and handled lists alike (the pending one shares its key with the count).
      void queryClient.invalidateQueries({ queryKey: chatKeys.allApprovals(workspace.id) });
    }
  };

  const onKeyDown = (event: ReactKeyboardEvent<HTMLElement>) => {
    if (event.defaultPrevented || isEditableTarget(event.target)) return;
    const action = inboxKeyAction(event);
    if (action === "next" || action === "previous") {
      event.preventDefault();
      move(action === "next" ? 1 : -1);
    } else if (action === "open" && selected && (event.target as HTMLElement).tagName !== "BUTTON") {
      event.preventDefault();
      open(selected);
    }
  };

  // J and K work right after the page loads, with nothing focused.
  useEffect(() => {
    const listener = (event: KeyboardEvent) => {
      const target = event.target;
      if (target !== document.body && target !== document.documentElement) return;
      if (document.querySelector('[data-shortcut-scope="modal"][data-open]')) return;
      onKeyDown(event as unknown as ReactKeyboardEvent<HTMLElement>);
    };
    document.addEventListener("keydown", listener);
    return () => document.removeEventListener("keydown", listener);
  });

  /** One row, of whatever kind, as the list draws it: the selected waiting one opens up. */
  const renderRow = (row: Listed, isHandled: boolean) => {
    const isSelected = selected?.key === row.key;
    const select = () => {
      picked.current = row.key;
      setSelectedKey(row.key);
    };
    if (row.registered) {
      const { Row } = row.registered.kind;
      return (
        <Row
          key={row.key}
          item={row.registered.item}
          selected={isSelected}
          handled={isHandled}
          onSelect={select}
          onOpen={() => open(row)}
          onAnswered={() => answered(row.key)}
        />
      );
    }
    const item = row.own;
    if (isAccessItem(item)) {
      return (
        <AccessListItem
          key={item.key}
          item={item}
          selected={isSelected}
          handled={isHandled}
          viewerId={me.user.id}
          workspaceId={workspace.id}
          onSelect={select}
          onOpen={() => open(row)}
          onAnswered={isHandled ? () => undefined : () => answered(row.key)}
        />
      );
    }
    // An agent asking with buttons, or to merge: the decision card itself (features/swarms).
    if (!isHandled && item.kind === "approval" && isSelected && isReadableDecision(item.approval)) {
      const answer = (decision: ApprovalDecision, message?: string) => void decide(item.approval, decision, message);
      return <InboxDecisionItem key={item.key} itemKey={item.key} approval={item.approval} agent={item.agent} agentName={item.agentName} viewerId={me.user.id} deciding={deciding[item.approval.id]} onDecide={answer} />;
    }
    // A plan from a run started plan first: the plan card itself, with Approve plan, Change plan and Cancel.
    if (!isHandled && item.kind === "approval" && isSelected && isPlanCard(item.approval)) {
      const approval = item.approval;
      return (
        <InboxPlanItem
          key={item.key}
          itemKey={item.key}
          approval={approval}
          agentName={item.agentName}
          viewerId={me.user.id}
          deciding={deciding[approval.id]}
          changing={denying === approval.id}
          onChangingChange={(value) => setDenying(value ? approval.id : null)}
          onDecide={(decision, message, options) => void decide(approval, decision, message, options)}
        />
      );
    }
    if (!isHandled && item.kind === "approval" && isSelected) {
      return (
        <ExpandedApproval
          key={item.key}
          item={item}
          viewerId={me.user.id}
          deciding={deciding[item.approval.id]}
          denying={denying === item.approval.id}
          onDenyingChange={(value) => setDenying(value ? item.approval.id : null)}
          onDecide={(decision, message) => void decide(item.approval, decision, message)}
          onOpen={() => open(row)}
          platform={platform}
        />
      );
    }
    const collapsed = <CollapsedRow key={item.key} item={item} selected={isSelected} onSelect={select} onOpen={() => open(row)} viewerId={me.user.id} handled={isHandled} />;
    // A lead's review, selected: Keep all and Rewind all with the files its agents changed (features/swarms).
    if (!isSelected || isHandled || item.kind !== "review") return collapsed;
    const leadFiles = Math.max(0, (item.review.files ?? 0) - (item.review.kept ?? 0) - (item.review.rewound ?? 0));
    return (
      <Fragment key={item.key}>
        {collapsed}
        <InboxReviewAll runId={item.review.runId} leadFiles={leadFiles} />
      </Fragment>
    );
  };

  return (
    <ShortcutScope page ref={pageRef} onKeyDown={onKeyDown} onClickCapture={onClickCapture} className="flex min-h-0 min-w-0 flex-1 flex-col bg-background">
      <header {...windowDragRegion()} className="flex h-10 shrink-0 items-center gap-2 border-b border-border pr-3" style={{ paddingLeft: leadingPadding }}>
        <LeadingPanelToggle />
        <h1 className="text-sm font-semibold">Inbox</h1>
        {teamLabel ? <span className="shrink-0 text-sm text-muted-foreground">· {teamLabel}</span> : null}
        <span className="flex-1 truncate text-xs text-muted-foreground">What your agents need from you, newest first</span>
        <WindowControlsSlot />
      </header>
      <div ref={listRef} className="min-h-0 flex-1 overflow-y-auto" role="list" aria-label="Inbox">
        {filter !== "done" ? (
          <>
            <SectionHeader
              icon={
                <span className="flex size-4 items-center justify-center rounded-[4px] bg-agent-tint">
                  <span className="size-1.5 rounded-full bg-agent" />
                </span>
              }
              title="Needs you"
              count={inbox.loaded ? needsYou.length : null}
            />
            {!inbox.loaded ? (
              <p className="px-4 py-3 text-xs text-muted-foreground">{inbox.error ? "Can't load the Inbox." : "Loading"}</p>
            ) : needsYou.length === 0 ? (
              <p className="px-4 py-3 text-xs text-muted-foreground">Nothing needs you right now.</p>
            ) : (
              needsYou.map((row) => renderRow(row, false))
            )}
          </>
        ) : null}
        {showHandled && (handled.length > 0 || filter === "done") ? (
          <>
            <SectionHeader
              icon={<HugeiconsIcon icon={CheckmarkCircle02Icon} strokeWidth={1.75} aria-hidden className="size-3.5 text-muted-foreground" />}
              title={filter === "done" ? "Done" : "Handled today"}
              count={handled.length}
            />
            {handled.length === 0 ? <p className="px-4 py-3 text-xs text-muted-foreground">Nothing handled yet.</p> : null}
            {handled.map((row) => renderRow(row, true))}
          </>
        ) : null}
      </div>
    </ShortcutScope>
  );
}

function SectionHeader({ icon, title, count }: { icon: ReactNode; title: string; count: number | null }) {
  return (
    <div className="flex h-8 shrink-0 items-center gap-2 border-b border-border bg-sidebar pr-3 pl-4">
      <span className="flex w-4 shrink-0 justify-center">{icon}</span>
      <span className="text-sm font-semibold">{title}</span>
      {count !== null ? <span className="text-sm text-muted-foreground tabular-nums">{count}</span> : null}
    </div>
  );
}

/** "Claude Code › DEV-31 Fix CSV import › in its sandbox". */
function Crumbs({ item }: { item: Extract<InboxItem, { kind: "approval" }> }) {
  const place = approvalPlace(item.approval);
  const chevron = <HugeiconsIcon icon={ArrowRight01Icon} strokeWidth={2} aria-hidden className="size-3 shrink-0 text-muted-foreground" />;
  return (
    <span className="flex min-w-0 items-center gap-1.5 text-xs text-muted-foreground">
      <span className="shrink-0">{item.agentName}</span>
      {item.context ? (
        <>
          {chevron}
          {item.context.id ? <span className="shrink-0">{item.context.id}</span> : null}
          {item.context.title ? <span className="truncate font-medium text-foreground">{item.context.title}</span> : null}
        </>
      ) : null}
      {place ? (
        <>
          {chevron}
          <span className="truncate">{place}</span>
        </>
      ) : null}
    </span>
  );
}

/** "Claude Code finished · 3 files changed +48 −12" (W24); the line counts while it waits for review. */
function ReviewLine({ review, agentName, handled }: { review: InboxReview; agentName: string | null; handled: boolean }) {
  return (
    <span className="flex min-w-0 items-center gap-1.5 text-xs">
      <span className="truncate text-muted-foreground">
        {agentName ? `${agentName} finished` : "Finished"}
        {review.files ? ` · ${plural(review.files, "file", "files")} changed` : ""}
      </span>
      {!handled && review.lines ? (
        <>
          <span className="shrink-0 font-medium text-success tabular-nums" aria-label={`${review.lines.added} lines added`}>
            +{review.lines.added}
          </span>
          <span className="shrink-0 font-medium text-destructive tabular-nums" aria-label={`${review.lines.removed} lines removed`}>
            −{review.lines.removed}
          </span>
        </>
      ) : null}
      {review.routine ? <RoutineKeep routine={review.routine} handled={handled} /> : null}
    </span>
  );
}

/** A routine's result the person keeps: "Monday client report · Fernway · keep by 11:30, then Sam", or late (contracts/routines.md, "Keeper"). */
function RoutineKeep({ routine, handled }: { routine: NonNullable<InboxReview["routine"]>; handled: boolean }) {
  const by = routine.dueAt ? new Date(routine.dueAt).toLocaleTimeString("en-US", { hour: "2-digit", minute: "2-digit", hour12: false }) : null;
  const then = routine.backup ? `, then ${routine.backup.name.split(/\s+/)[0]}` : "";
  return (
    <span className="flex min-w-0 items-center gap-1 text-muted-foreground">
      <span aria-hidden>·</span>
      <span className="truncate">
        {routine.name}
        {routine.lane ? ` · ${routine.lane}` : ""}
      </span>
      {!handled && routine.late ? (
        <span className="flex shrink-0 items-center gap-1 font-medium text-warning">
          <HugeiconsIcon icon={Alert02Icon} strokeWidth={2} aria-hidden className="size-3" />
          late
        </span>
      ) : !handled && by ? (
        <span className="shrink-0">
          · keep by {by}
          {then}
        </span>
      ) : null}
    </span>
  );
}

function ItemMark({ item, dim }: { item: InboxItem; dim?: boolean }) {
  return (
    <span className={cn("shrink-0", dim && "opacity-60")}>
      <AgentLogo agent={item.agent} size={28} builtInMark="sparkle" />
    </span>
  );
}

function CollapsedRow({
  item,
  selected,
  onSelect,
  onOpen,
  viewerId,
  handled = false,
}: {
  item: Exclude<InboxItem, AccessItem>;
  selected: boolean;
  onSelect: () => void;
  onOpen: () => void;
  viewerId: string;
  handled?: boolean;
}) {
  const title =
    item.kind === "review"
      ? (item.context?.title ?? (item.review.kind === "chat" ? "Chat" : item.review.kind === "fix" ? "Fix with agent" : "Task"))
      : approvalLabel(item.approval);
  return (
    <div
      role="listitem"
      data-inbox-key={item.key}
      aria-selected={selected}
      tabIndex={-1}
      onClick={onSelect}
      onDoubleClick={onOpen}
      className={cn(
        "relative flex h-13.5 shrink-0 cursor-default items-center gap-3 border-b border-border px-4 outline-none",
        selected ? "bg-muted" : "hover:bg-muted/60",
      )}
    >
      <ItemMark item={item} dim={handled && item.kind === "review"} />
      <div className="flex min-w-0 flex-1 flex-col gap-0.75">
        {item.kind === "review" ? (
          <span className="flex min-w-0 items-center gap-2 text-sm">
            {/* W30: a chat run's review carries the chat's mark beside the chat's title. */}
            {item.review.kind === "chat" ? (
              <HugeiconsIcon icon={Message01Icon} strokeWidth={2} aria-hidden className="-mr-0.5 size-3.5 shrink-0 text-muted-foreground" />
            ) : item.review.kind === "fix" ? (
              <HugeiconsIcon icon={AgentSparkleIcon} strokeWidth={2} aria-hidden className="-mr-0.5 size-3.5 shrink-0 text-muted-foreground" />
            ) : null}
            {item.context?.id ? <span className="shrink-0 text-muted-foreground">{item.context.id}</span> : null}
            <button type="button" onClick={onOpen} className={cn("truncate text-left font-semibold outline-none hover:underline focus-visible:underline", handled && "font-medium text-muted-foreground")}>
              {title}
            </button>
          </span>
        ) : (
          <span className={cn("truncate text-sm", handled ? "font-medium text-muted-foreground" : "font-semibold text-foreground")}>{title}</span>
        )}
        {item.kind === "approval" ? <Crumbs item={item} /> : <ReviewLine review={item.review} agentName={item.agentName} handled={handled} />}
      </div>
      <span className="flex w-35 shrink-0 items-center gap-1.25">
        {handled && item.kind === "review" ? (
          <ReviewOutcome review={item.review} />
        ) : handled && item.kind === "approval" ? (
          <>
            <HugeiconsIcon
              icon={item.approval.status === "allowed" ? Tick02Icon : UnavailableIcon}
              strokeWidth={2}
              aria-hidden
              className={cn("size-3.5 shrink-0", item.approval.status === "allowed" ? "text-success" : "text-muted-foreground")}
            />
            <span className="truncate text-xs text-foreground">{approvalOutcome(item.approval, { userId: viewerId, name: "" }, viewerId)}</span>
          </>
        ) : item.kind === "approval" ? (
          <span className="flex h-4.5 items-center rounded-sm bg-agent-tint px-1.5 text-2xs font-medium text-agent-foreground">Approval</span>
        ) : (
          <span className="flex h-4.5 items-center rounded-sm bg-tint px-1.5 text-2xs font-medium text-tint-foreground">Review</span>
        )}
      </span>
      <span className="w-16 shrink-0 text-right text-xs text-muted-foreground">{handled ? (isToday(item.at) ? clockTime(item.at) : timeAgo(item.at)) : timeAgo(item.at)}</span>
      {selected && item.kind === "review" && !handled ? (
        // W30: the selected review says where ↵ goes. The page's ↵ opens it; this is the same, by pointer.
        <KeyTooltip keys="enter">
          <Button variant="outline" onClick={onOpen} className="absolute top-3.25 right-4">
            {item.review.kind === "chat" ? "Open chat" : item.review.kind === "fix" ? "Open run" : "Open task"}
          </Button>
        </KeyTooltip>
      ) : null}
    </div>
  );
}

/** How a handled review ended (W30): each part with its mark, ✓ kept, ↩ rewound, ✓✓ done. */
function ReviewOutcome({ review }: { review: InboxReview }) {
  return (
    <>
      {reviewOutcomeParts(review).map((part) => (
        <span key={part.text} className="flex min-w-0 items-center gap-1.25 pr-1.25 last:pr-0">
          <HugeiconsIcon
            icon={part.mark === "kept" ? Tick02Icon : part.mark === "rewound" ? Undo02Icon : TickDouble02Icon}
            strokeWidth={2}
            aria-hidden
            className={cn("size-3.5 shrink-0", part.mark === "kept" ? "text-success" : "text-muted-foreground")}
          />
          <span className="truncate text-xs text-foreground">{part.text}</span>
        </span>
      ))}
    </>
  );
}

function ExpandedApproval({
  item,
  viewerId,
  deciding,
  denying,
  onDenyingChange,
  onDecide,
  onOpen,
  platform,
}: {
  item: Extract<InboxItem, { kind: "approval" }>;
  viewerId: string;
  deciding: ApprovalDecision | undefined;
  denying: boolean;
  onDenyingChange: (denying: boolean) => void;
  onDecide: (decision: ApprovalDecision, message?: string) => void;
  onOpen: () => void;
  platform: ReturnType<typeof useKbdPlatform>;
}) {
  const { approval } = item;
  const [reason, setReason] = useState("");
  const now = useNow(1_000, Boolean(approval.expiresAt));
  const busy = deciding !== undefined;
  const mine = approval.requestedFor.userId === viewerId;
  const allowable = canAllow(approval);
  const asksWhy = hearsWhy(approval);

  const deny = (event?: FormEvent) => {
    event?.preventDefault();
    onDecide("deny", reason);
  };

  return (
    <div role="listitem" data-inbox-key={item.key} aria-selected className="flex items-start gap-3 border-b border-border bg-muted px-4 pt-3 pb-3.5">
      <ItemMark item={item} />
      <div className="flex min-w-0 flex-1 flex-col gap-2">
        <div className="flex flex-col gap-0.75">
          <div className="flex h-4.5 items-center gap-2">
            <button type="button" onClick={onOpen} className="truncate text-left text-sm font-semibold text-foreground outline-none hover:underline focus-visible:underline">
              {approvalLabel(approval)}
            </button>
            <span className="flex-1" />
            <span className="shrink-0 text-xs text-muted-foreground">{timeAgo(approval.createdAt)}</span>
          </div>
          <Crumbs item={item} />
        </div>
        <ApprovalInput approval={approval} agentName={item.agentName} mine={mine} className="bg-background py-2" />
        {denying && mine ? (
          <form onSubmit={deny} className="flex items-center gap-2">
            <Input
              autoFocus
              aria-label="Why not? Optional, it goes back to the agent"
              placeholder={`Tell ${item.agentName} why (optional)`}
              value={reason}
              maxLength={2000}
              disabled={busy}
              onChange={(event) => setReason(event.target.value)}
              onKeyDown={(event) => {
                // Held down, the ⌘⌫ that opened this field would deny before a word is typed.
                if (!reason && !event.repeat && matchesShortcut(event.nativeEvent, APPROVAL_SHORTCUTS.deny, platform)) {
                  event.preventDefault();
                  onDecide("deny");
                }
              }}
              className="h-7 min-w-0 flex-1 bg-background"
            />
            <Button type="button" variant="ghost" shortcut="escape" disabled={busy} onClick={() => onDenyingChange(false)}>
              Cancel
            </Button>
            <KeyTooltip keys="enter">
              <Button type="submit" variant="destructive" loading={deciding === "deny"}>
                Deny
              </Button>
            </KeyTooltip>
          </form>
        ) : (
          <div className="flex items-center gap-2">
            <span className="flex min-w-0 items-center gap-1.25 text-xs text-muted-foreground">
              <HugeiconsIcon icon={Clock01Icon} strokeWidth={1.75} aria-hidden className="size-3.5 shrink-0" />
              <span className="truncate">{waitLine(approval, item.agentName, now)}</span>
            </span>
            <span className="flex-1" />
            {mine ? (
              <>
                <Button
                  variant="ghost"
                  shortcut={APPROVAL_SHORTCUTS.deny}
                  loading={deciding === "deny"}
                  disabled={busy && deciding !== "deny"}
                  onClick={() => (asksWhy ? onDenyingChange(true) : onDecide("deny"))}
                >
                  {asksWhy ? "Deny" : "Not now"}
                </Button>
                {offersAlwaysAllow(approval, approval.run) ? (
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
              </>
            ) : null}
          </div>
        )}
      </div>
    </div>
  );
}
