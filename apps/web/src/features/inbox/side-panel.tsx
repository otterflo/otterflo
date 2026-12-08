import { useQueryClient } from "@tanstack/react-query";
import { Link, useLocation, useSearch } from "@tanstack/react-router";
import { useMemo, useState } from "react";
import { Button } from "@otterflo/ui/components/button";
import { SidebarContent, SidebarGroupLabel, SidebarMenu, SidebarMenuButton, SidebarMenuItem } from "@otterflo/ui/components/sidebar";
import { Tooltip, TooltipContent, TooltipTrigger } from "@otterflo/ui/components/tooltip";
import { CheckmarkCircle02Icon, FileValidationIcon, HugeiconsIcon, InboxIcon, SecurityCheckIcon, TickDouble02Icon } from "@otterflo/ui/lib/icons";
import { AgentLogo } from "@/lib/agents";
import { useActiveWorkspace } from "@/lib/api/use-workspace";
import { at } from "@/lib/links";
import { markAllReviewsDone } from "./mark-done";
import { useRegisteredRows, type RegisteredRow } from "./row-registry";
import type { InboxFilter, InboxSearch } from "./search";
import { useInboxItems, type InboxItem } from "./use-inbox";
import { InFlightMenu, isInFlightPath } from "@/features/swarms/in-flight-link";
import { SidePanelHeader } from "@/shell/side-panel-header";
import { RefreshMenuItem } from "@/shell/refresh-menu-item";

/*
 * The Inbox's side panel (W24): Mark all done, the filters with their counts, and the agents
 * items came from. It shows with the activity; the page itself loads when it's first opened.
 */
export function InboxSidePanel() {
  const search = useSearch({ strict: false }) as InboxSearch;
  const { workspace } = useActiveWorkspace();
  const queryClient = useQueryClient();
  const inbox = useInboxItems({ handled: "today" });
  // Rows other features register (./row-registry.ts) count under All, and under their own
  // "From" entry when their kind has one (Routines).
  const registeredRows = useRegisteredRows({ handled: null }).needsYou;
  const registered = registeredRows.length;
  const senders = useMemo(() => {
    const byKind = new Map<string, { id: string; label: string; icon: NonNullable<RegisteredRow["kind"]["from"]>["icon"]; count: number }>();
    for (const row of registeredRows) {
      const from = row.kind.from;
      if (!from) continue;
      const entry = byKind.get(from.id) ?? { ...from, count: 0 };
      entry.count++;
      byKind.set(from.id, entry);
    }
    return [...byKind.values()];
  }, [registeredRows]);
  const filter: InboxFilter = search.show ?? "all";
  // In flight sits beside the Inbox, in its activity (features/swarms/in-flight-page.tsx).
  const onInFlight = useLocation({ select: (location) => isInFlightPath(location.pathname) });
  const [marking, setMarking] = useState(false);
  const markAll = () => {
    setMarking(true);
    void markAllReviewsDone({ workspaceId: workspace.id, queryClient }).finally(() => setMarking(false));
  };

  const approvals = inbox.needsYou.filter((item) => item.kind === "approval").length;
  const reviews = inbox.needsYou.filter((item) => item.kind === "review").length;
  const agents = useMemo(() => {
    const byAgent = new Map<string, { id: string; name: string; agent: InboxItem["agent"]; count: number }>();
    for (const item of inbox.needsYou) {
      if (!item.agentId) continue;
      const entry = byAgent.get(item.agentId) ?? { id: item.agentId, name: item.agentName ?? item.agentId, agent: item.agent, count: 0 };
      entry.count++;
      byAgent.set(item.agentId, entry);
    }
    return [...byAgent.values()].sort((a, b) => b.count - a.count || a.name.localeCompare(b.name));
  }, [inbox.needsYou]);

  const row = (value: InboxFilter, label: string, icon: typeof InboxIcon, count: number | null) => (
    <SidebarMenuItem key={value}>
      <SidebarMenuButton
        isActive={filter === value && !search.from && !onInFlight}
        render={<Link {...at.inbox()} search={value === "all" ? {} : { show: value }} />}
      >
        <HugeiconsIcon icon={icon} strokeWidth={1.5} />
        <span className="min-w-0 flex-1 truncate">{label}</span>
        {count !== null ? <span className="shrink-0 text-xs text-muted-foreground tabular-nums group-data-active/menu-button:text-selected-foreground">{count}</span> : null}
      </SidebarMenuButton>
    </SidebarMenuItem>
  );

  return (
    <>
      <SidePanelHeader menu={<RefreshMenuItem />}>
        Inbox
        {inbox.reviewsAvailable ? (
          <Tooltip>
            <TooltipTrigger
              render={
                <Button
                  variant="ghost"
                  size="icon-sm"
                  aria-label="Mark all done"
                  disabled={inbox.openReviewCount === 0 || marking}
                  onClick={markAll}
                />
              }
            >
              <HugeiconsIcon icon={TickDouble02Icon} strokeWidth={1.5} />
            </TooltipTrigger>
            <TooltipContent>Mark all done</TooltipContent>
          </Tooltip>
        ) : null}
      </SidePanelHeader>
      <SidebarContent className="px-2 pb-2">
        <SidebarMenu aria-label="Show">
          {row("all", "All", InboxIcon, inbox.loaded ? inbox.needsYou.length + registered : null)}
          {row("approvals", "Approvals", SecurityCheckIcon, inbox.loaded ? approvals : null)}
          {inbox.reviewsAvailable ? row("review", "To review", FileValidationIcon, reviews) : null}
          {inbox.historyAvailable ? row("done", "Done", CheckmarkCircle02Icon, null) : null}
        </SidebarMenu>
        <InFlightMenu active={onInFlight} />
        {agents.length > 0 || senders.length > 0 ? (
          <>
            <SidebarGroupLabel>From</SidebarGroupLabel>
            <SidebarMenu aria-label="From">
              {agents.map((agent) => (
                <SidebarMenuItem key={agent.id}>
                  <SidebarMenuButton isActive={search.from === agent.id} render={<Link {...at.inbox()} search={{ from: agent.id }} />}>
                    <AgentLogo agent={agent.agent} size={16} builtInMark="sparkle" />
                    <span className="min-w-0 flex-1 truncate">{agent.name}</span>
                    <span className="shrink-0 text-xs text-muted-foreground tabular-nums">{agent.count}</span>
                  </SidebarMenuButton>
                </SidebarMenuItem>
              ))}
              {senders.map((sender) => (
                <SidebarMenuItem key={sender.id}>
                  <SidebarMenuButton isActive={search.from === sender.id} render={<Link {...at.inbox()} search={{ from: sender.id }} />}>
                    <HugeiconsIcon icon={sender.icon} strokeWidth={1.5} />
                    <span className="min-w-0 flex-1 truncate">{sender.label}</span>
                    <span className="shrink-0 text-xs text-muted-foreground tabular-nums">{sender.count}</span>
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
