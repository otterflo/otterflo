import { useQueryClient } from "@tanstack/react-query";
import { Link, useNavigate, useSearch } from "@tanstack/react-router";
import { useEffect, useMemo, useRef, useState, type FormEvent, type KeyboardEvent as ReactKeyboardEvent, type ReactNode } from "react";
import { Button } from "@otterflo/ui/components/button";
import { Input } from "@otterflo/ui/components/input";
import { Kbd, ShortcutScope, useKbdPlatform } from "@otterflo/ui/components/kbd";
import { SidebarContent, SidebarGroupLabel, SidebarHeader, SidebarMenu, SidebarMenuButton, SidebarMenuItem, SidebarTitle } from "@otterflo/ui/components/sidebar";
import { toast } from "@otterflo/ui/components/sonner";
import {
  ArrowRight01Icon,
  CheckmarkCircle02Icon,
  Clock01Icon,
  FileValidationIcon,
  HugeiconsIcon,
  InboxIcon,
  SecurityCheckIcon,
  Tick02Icon,
  UnavailableIcon,
} from "@otterflo/ui/lib/icons";
import { isEditableTarget, matchesShortcut } from "@otterflo/ui/lib/shortcuts";
import { cn } from "@otterflo/ui/lib/utils";
import { queryKeys } from "@/lib/api/queries";
import { useActiveWorkspace } from "@/lib/api/use-workspace";
import { AgentLogo } from "@/features/chats/agent-logo";
import { chatKeys, chatsApi } from "@/features/chats/api";
import { approvalOutcome, approvalPlace, approvalPreview, approvalQuestion } from "@/features/chats/approval-text";
import { clockTime, isToday, plural, timeAgo, timeLeft } from "@/features/chats/format";
import { APPROVAL_SHORTCUTS } from "@/features/chats/keys";
import type { Approval, ApprovalDecision } from "@/features/chats/run-types";
import { useNow } from "@/features/chats/use-now";
import { useInboxItems, type InboxItem } from "./use-inbox";

/*
 * The Inbox (W24): what agents need from the person, newest first. "Needs you" holds pending
 * approvals and tasks they started that wait in review; the selected row opens up, and its keys
 * answer it (⌘↵ Allow once, ⌥⌘↵ Always allow, ⌘⌫ Deny); J and K (or ↑ ↓) move. "Handled today"
 * lists what they answered. Filters and agents sit in the side panel.
 */

export type InboxFilter = "all" | "approvals" | "review" | "done";

export interface InboxSearch {
  show?: Exclude<InboxFilter, "all">;
  from?: string;
}

export function validateInboxSearch(search: Record<string, unknown>): InboxSearch {
  const show = search.show;
  return {
    show: show === "approvals" || show === "review" || show === "done" ? show : undefined,
    from: typeof search.from === "string" && search.from ? search.from : undefined,
  };
}

function matchesFilter(item: InboxItem, filter: InboxFilter, from: string | undefined): boolean {
  if (from && item.agentId !== from) return false;
  if (filter === "approvals") return item.kind === "approval";
  if (filter === "review") return item.kind === "review";
  return true;
}

// Side panel ------------------------------------------------------------------------------------

export function InboxSidePanel() {
  const search = useSearch({ strict: false }) as InboxSearch;
  const inbox = useInboxItems({ history: true });
  const filter: InboxFilter = search.show ?? "all";

  const approvals = inbox.needsYou.filter((item) => item.kind === "approval").length;
  const reviews = inbox.needsYou.filter((item) => item.kind === "review").length;
  const agents = useMemo(() => {
    const byAgent = new Map<string, { id: string; name: string; count: number }>();
    for (const item of inbox.needsYou) {
      if (!item.agentId) continue;
      const entry = byAgent.get(item.agentId) ?? { id: item.agentId, name: item.agentName ?? item.agentId, count: 0 };
      entry.count++;
      byAgent.set(item.agentId, entry);
    }
    return [...byAgent.values()].sort((a, b) => b.count - a.count || a.name.localeCompare(b.name));
  }, [inbox.needsYou]);

  const row = (value: InboxFilter, label: string, icon: typeof InboxIcon, count: number | null) => (
    <SidebarMenuItem key={value}>
      <SidebarMenuButton
        isActive={filter === value && !search.from}
        render={<Link to="/inbox" search={value === "all" ? {} : { show: value }} />}
      >
        <HugeiconsIcon icon={icon} strokeWidth={1.5} />
        <span className="min-w-0 flex-1 truncate">{label}</span>
        {count !== null ? <span className="shrink-0 text-xs text-muted-foreground tabular-nums group-data-active/menu-button:text-tint-foreground">{count}</span> : null}
      </SidebarMenuButton>
    </SidebarMenuItem>
  );

  return (
    <>
      <SidebarHeader>
        <SidebarTitle>Inbox</SidebarTitle>
      </SidebarHeader>
      <SidebarContent className="px-2 pb-2">
        <SidebarMenu aria-label="Show">
          {row("all", "All", InboxIcon, inbox.loaded ? inbox.needsYou.length : null)}
          {row("approvals", "Approvals", SecurityCheckIcon, inbox.loaded ? approvals : null)}
          {inbox.reviewsAvailable ? row("review", "To review", FileValidationIcon, reviews) : null}
          {inbox.historyAvailable ? row("done", "Done", CheckmarkCircle02Icon, null) : null}
        </SidebarMenu>
        {agents.length > 0 ? (
          <>
            <SidebarGroupLabel>From</SidebarGroupLabel>
            <SidebarMenu aria-label="From">
              {agents.map((agent) => (
                <SidebarMenuItem key={agent.id}>
                  <SidebarMenuButton isActive={search.from === agent.id} render={<Link to="/inbox" search={{ from: agent.id }} />}>
                    <AgentLogo agentId={agent.id} size={16} builtIn="wand" />
                    <span className="min-w-0 flex-1 truncate">{agent.name}</span>
                    <span className="shrink-0 text-xs text-muted-foreground tabular-nums">{agent.count}</span>
                  </SidebarMenuButton>
                </SidebarMenuItem>
              ))}
            </SidebarMenu>
          </>
        ) : null}
      </SidebarContent>
    </>
  );
}

// Page ------------------------------------------------------------------------------------------

export function InboxPage() {
  const search = useSearch({ strict: false }) as InboxSearch;
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const { me, workspace } = useActiveWorkspace();
  const inbox = useInboxItems({ history: true, live: true, details: true });
  const filter: InboxFilter = search.show ?? "all";
  const platform = useKbdPlatform();

  const needsYou = inbox.needsYou.filter((item) => filter !== "done" && matchesFilter(item, filter, search.from));
  const handled = inbox.handled.filter((item) => matchesFilter(item, "all", search.from) && (filter === "done" || isToday(item.at)));
  const showHandled = inbox.historyAvailable && (filter === "all" || filter === "done");
  const rows = useMemo(() => [...needsYou, ...(showHandled ? handled : [])], [needsYou, handled, showHandled]);

  const [selectedKey, setSelectedKey] = useState<string | null>(null);
  const [denying, setDenying] = useState<string | null>(null);
  const [deciding, setDeciding] = useState<Record<string, ApprovalDecision>>({});
  const selected = rows.find((item) => item.key === selectedKey) ?? needsYou[0] ?? null;
  const listRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!selected) return;
    listRef.current?.querySelector(`[data-inbox-key="${CSS.escape(selected.key)}"]`)?.scrollIntoView({ block: "nearest" });
  }, [selected]);

  const move = (delta: number) => {
    if (rows.length === 0) return;
    const index = selected ? rows.findIndex((item) => item.key === selected.key) : -1;
    const next = rows[Math.min(rows.length - 1, Math.max(0, index + delta))];
    if (next) {
      setSelectedKey(next.key);
      setDenying(null);
    }
  };

  const open = (item: InboxItem) => {
    if (item.kind === "review" && item.task.id) void navigate({ to: "/tasks/$taskId", params: { taskId: item.task.id } });
    if (item.kind === "approval") {
      const run = item.approval.run;
      if (run?.taskId) void navigate({ to: "/tasks/$taskId", params: { taskId: run.taskId } });
      else if (run?.chatId) void navigate({ to: "/chats/$chatId", params: { chatId: run.chatId } });
    }
  };

  const decide = async (approval: Approval, decision: ApprovalDecision, message?: string) => {
    setDeciding((previous) => ({ ...previous, [approval.id]: decision }));
    try {
      await chatsApi.decideApproval(approval.id, decision, message);
      // The next waiting item takes the selection.
      const index = rows.findIndex((item) => item.key === `approval:${approval.id}`);
      const next = rows.slice(index + 1).find((item) => needsYou.includes(item)) ?? needsYou.filter((item) => item.key !== `approval:${approval.id}`)[0];
      setSelectedKey(next?.key ?? null);
      setDenying(null);
    } catch (error) {
      toast.error("Couldn't answer", { description: error instanceof Error ? error.message : undefined });
    } finally {
      setDeciding((previous) => {
        const next = { ...previous };
        delete next[approval.id];
        return next;
      });
      void queryClient.invalidateQueries({ queryKey: queryKeys.pendingApprovals(workspace.id) });
      void queryClient.invalidateQueries({ queryKey: chatKeys.approvals(workspace.id, "all") });
    }
  };

  const onKeyDown = (event: ReactKeyboardEvent<HTMLElement>) => {
    if (event.defaultPrevented || isEditableTarget(event.target)) return;
    const plain = !event.metaKey && !event.ctrlKey && !event.altKey && !event.shiftKey;
    if (plain && (event.key === "j" || event.key === "ArrowDown")) {
      event.preventDefault();
      move(1);
    } else if (plain && (event.key === "k" || event.key === "ArrowUp")) {
      event.preventDefault();
      move(-1);
    } else if (plain && event.key === "Enter" && selected && (event.target as HTMLElement).tagName !== "BUTTON") {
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

  return (
    <ShortcutScope page onKeyDown={onKeyDown} className="flex min-h-0 min-w-0 flex-1 flex-col bg-background">
      <header className="flex h-11 shrink-0 items-center gap-2 border-b border-border pr-3 pl-4">
        <h1 className="text-sm font-semibold">Inbox</h1>
        <span className="truncate text-xs text-muted-foreground">What your agents need from you, newest first</span>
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
              needsYou.map((item) =>
                item.kind === "approval" && selected?.key === item.key ? (
                  <ExpandedApproval
                    key={item.key}
                    item={item}
                    viewerId={me.user.id}
                    deciding={deciding[item.approval.id]}
                    denying={denying === item.approval.id}
                    onDenyingChange={(value) => setDenying(value ? item.approval.id : null)}
                    onDecide={(decision, message) => void decide(item.approval, decision, message)}
                    onOpen={() => open(item)}
                    platform={platform}
                  />
                ) : (
                  <CollapsedRow key={item.key} item={item} selected={selected?.key === item.key} onSelect={() => setSelectedKey(item.key)} onOpen={() => open(item)} viewerId={me.user.id} />
                ),
              )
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
            {handled.length === 0 ? <p className="px-4 py-3 text-xs text-muted-foreground">Nothing answered yet.</p> : null}
            {handled.map((item) => (
              <CollapsedRow
                key={item.key}
                item={item}
                selected={selected?.key === item.key}
                onSelect={() => setSelectedKey(item.key)}
                onOpen={() => open(item)}
                viewerId={me.user.id}
                handled
              />
            ))}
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
          <span className={cn("truncate", place.startsWith("in ") ? "" : "font-mono")}>{place}</span>
        </>
      ) : null}
    </span>
  );
}

function ItemMark({ item, dim }: { item: InboxItem; dim?: boolean }) {
  return (
    <span className={cn("shrink-0", dim && "opacity-60")}>
      <AgentLogo agentId={item.agentId} size={28} builtIn="wand" />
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
  item: InboxItem;
  selected: boolean;
  onSelect: () => void;
  onOpen: () => void;
  viewerId: string;
  handled?: boolean;
}) {
  const title = item.kind === "approval" ? approvalQuestion(item.approval.title) : item.task.title;
  return (
    <div
      role="listitem"
      data-inbox-key={item.key}
      aria-selected={selected}
      tabIndex={-1}
      onClick={onSelect}
      onDoubleClick={onOpen}
      className={cn(
        "flex h-13.5 shrink-0 cursor-default items-center gap-3 border-b border-border px-4 outline-none",
        selected ? "bg-muted" : "hover:bg-muted/60",
      )}
    >
      <ItemMark item={item} dim={handled && item.kind === "review"} />
      <div className="flex min-w-0 flex-1 flex-col gap-0.75">
        {item.kind === "review" ? (
          <span className="flex min-w-0 items-center gap-2 text-sm">
            <span className="shrink-0 text-muted-foreground">{item.task.id}</span>
            <button type="button" onClick={onOpen} className={cn("truncate text-left font-semibold outline-none hover:underline focus-visible:underline", handled && "font-medium text-muted-foreground")}>
              {title}
            </button>
          </span>
        ) : (
          <span className={cn("truncate text-sm", handled ? "font-medium text-muted-foreground" : "font-semibold text-foreground")}>{title}</span>
        )}
        {item.kind === "approval" ? (
          <Crumbs item={item} />
        ) : (
          <span className="truncate text-xs text-muted-foreground">
            {item.agentName ? `${item.agentName} finished` : "Waiting for your review"}
            {item.run && item.run.changedFiles > 0 ? ` · ${plural(item.run.changedFiles, "file", "files")} changed` : ""}
          </span>
        )}
      </div>
      <span className="flex w-35 shrink-0 items-center gap-1.25">
        {handled && item.kind === "approval" ? (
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
    </div>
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
  const left = timeLeft(approval.expiresAt, now);
  const preview = approvalPreview(approval);
  const busy = deciding !== undefined;
  const mine = approval.requestedFor.userId === viewerId;
  const minutes = left ? Math.max(1, Math.ceil(left.ms / 60_000)) : null;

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
              {approvalQuestion(approval.title)}
            </button>
            <span className="flex-1" />
            <span className="shrink-0 text-xs text-muted-foreground">{timeAgo(approval.createdAt)}</span>
          </div>
          <Crumbs item={item} />
        </div>
        {preview ? (
          <pre className="max-h-48 overflow-auto rounded-md border border-border bg-background px-3 py-2 font-mono text-xs leading-[18px] whitespace-pre-wrap text-foreground">{preview}</pre>
        ) : approval.details ? (
          <p className="text-xs text-muted-foreground">{approval.details}</p>
        ) : null}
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
                if (!reason && matchesShortcut(event.nativeEvent, APPROVAL_SHORTCUTS.deny, platform)) {
                  event.preventDefault();
                  onDecide("deny");
                }
              }}
              className="h-7 min-w-0 flex-1 bg-background"
            />
            <Button type="button" variant="ghost" shortcut="escape" disabled={busy} onClick={() => onDenyingChange(false)}>
              Cancel
            </Button>
            <Button type="submit" variant="destructive" loading={deciding === "deny"}>
              Deny
              <Kbd aria-hidden variant="quiet" size="sm">
                ↵
              </Kbd>
            </Button>
          </form>
        ) : (
          <div className="flex items-center gap-2">
            <span className="flex min-w-0 items-center gap-1.25 text-xs text-muted-foreground">
              <HugeiconsIcon icon={Clock01Icon} strokeWidth={1.75} aria-hidden className="size-3.5 shrink-0" />
              <span className="truncate">
                {minutes !== null
                  ? `${item.agentName} waits ${minutes === 1 ? "1 more minute" : `${minutes} more minutes`}, then carries on without it`
                  : `${item.agentName} waits until you answer`}
              </span>
            </span>
            <span className="flex-1" />
            {mine ? (
              <>
                <Button variant="ghost" shortcut={APPROVAL_SHORTCUTS.deny} disabled={busy} onClick={() => onDenyingChange(true)}>
                  Deny
                </Button>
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
              </>
            ) : null}
          </div>
        )}
      </div>
    </div>
  );
}
