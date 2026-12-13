import { useQueryClient } from "@tanstack/react-query";
import { useLocation, useNavigate, useSearch } from "@tanstack/react-router";
import { useMemo, useState } from "react";
import { Button } from "@otterflo/ui/components/button";
import { DropdownMenuSeparator } from "@otterflo/ui/components/dropdown-menu";
import { Tooltip, TooltipContent, TooltipTrigger } from "@otterflo/ui/components/tooltip";
import {
  AirplaneTakeOff01Icon,
  CheckmarkCircle02Icon,
  FileValidationIcon,
  HugeiconsIcon,
  InboxIcon,
  SecurityCheckIcon,
  SquareLock02Icon,
  TickDouble02Icon,
  UserIcon,
} from "@otterflo/ui/lib/icons";
import { AgentLogo } from "@/lib/agents";
import { useActiveWorkspace } from "@/lib/api/use-workspace";
import { at } from "@/lib/links";
import { useTaskTeams } from "@/features/tasks/task-bits";
import { ActivitySidePanel, MetaCount, PinnedRow, PinnedRows } from "@/features/side-panel/activity-side-panel";
import { PanelTree, usePanelOpen, type PanelNode } from "@/features/side-panel/panel-tree";
import type { SidePanelSection } from "@/features/side-panel/registry";
import { teamspaceNodes } from "@/features/side-panel/teamspace-tree";
import { groupByTeamspace } from "@/features/side-panel/teamspace-groups";
import { IN_FLIGHT_PATH, isInFlightPath } from "@/features/swarms/in-flight-link";
import { RefreshMenuItem } from "@/shell/refresh-menu-item";
import { markAllReviewsDone } from "./mark-done";
import { useRegisteredRows, type RegisteredRow } from "./row-registry";
import type { InboxFilter, InboxSearch } from "./search";
import { inboxItemTeam, JUST_YOU, useInboxTeamContext } from "./teams";
import { useInboxItems, type InboxItem } from "./use-inbox";

/*
 * The Inbox's side panel (W24; 2026-12-08 the frame every activity has): All pinned with what needs
 * the person; then Views (Approvals, To review, Done, In flight), From (the agents and kinds items
 * came from), Teamspaces (each teamspace's items, with how many need the person) and Private (Just
 * you: the person's own, a chat's card or a request to join one). It shows with the activity; the
 * page itself loads when it's first opened.
 */
export function InboxSidePanel() {
  const { workspace } = useActiveWorkspace();
  const queryClient = useQueryClient();
  const inbox = useInboxItems({ handled: "today" });
  const registered = useRegisteredRows({ handled: null }).needsYou.length;
  const navigate = useNavigate();
  const here = useInboxHere();
  const [marking, setMarking] = useState(false);
  const markAll = () => {
    setMarking(true);
    void markAllReviewsDone({ workspaceId: workspace.id, queryClient }).finally(() => setMarking(false));
  };

  return (
    <ActivitySidePanel
      activity="inbox"
      title={
        <>
          <span className="truncate">Inbox</span>
          {inbox.reviewsAvailable ? (
            <Tooltip>
              <TooltipTrigger
                render={<Button variant="ghost" size="icon-sm" aria-label="Mark all done" disabled={inbox.openReviewCount === 0 || marking} onClick={markAll} />}
              >
                <HugeiconsIcon icon={TickDouble02Icon} strokeWidth={1.5} />
              </TooltipTrigger>
              <TooltipContent>Mark all done</TooltipContent>
            </Tooltip>
          ) : null}
        </>
      }
      menu={(sectionItems) => (
        <>
          {sectionItems}
          <DropdownMenuSeparator />
          <RefreshMenuItem />
        </>
      )}
      pinned={
        <PinnedRows>
          <PinnedRow
            label="All"
            icon={InboxIcon}
            selected={here.filter === "all" && !here.search.from && !here.search.team && !here.inFlight}
            trailing={inbox.loaded ? <MetaCount value={inbox.needsYou.length + registered} /> : null}
            onOpen={() => void navigate({ ...at.inbox(), search: {} })}
          />
        </PinnedRows>
      }
      sections={INBOX_SECTIONS}
    />
  );
}

/** What the Inbox shows now: its filter, its query, or In flight. */
function useInboxHere() {
  const search = useSearch({ strict: false }) as InboxSearch;
  const inFlight = useLocation({ select: (location) => isInFlightPath(location.pathname) });
  return { search, filter: (search.show ?? "all") as InboxFilter, inFlight };
}

function ViewsRows() {
  const { workspace } = useActiveWorkspace();
  const navigate = useNavigate();
  const inbox = useInboxItems({ handled: "today" });
  const here = useInboxHere();
  const approvals = inbox.needsYou.filter((item) => item.kind === "approval").length;
  const reviews = inbox.needsYou.filter((item) => item.kind === "review").length;
  const view = (value: Exclude<InboxFilter, "all">, label: string, icon: typeof InboxIcon, count: number | null): PanelNode => ({
    key: value,
    label,
    icon: <HugeiconsIcon icon={icon} strokeWidth={1.5} aria-hidden />,
    meta: count !== null ? <MetaCount value={count} /> : null,
    selected: here.filter === value && !here.search.from && !here.search.team && !here.inFlight,
    onOpen: () => void navigate({ ...at.inbox(), search: { show: value } }),
  });
  const nodes: PanelNode[] = [
    view("approvals", "Approvals", SecurityCheckIcon, inbox.loaded ? approvals : null),
    ...(inbox.reviewsAvailable ? [view("review", "To review", FileValidationIcon, reviews)] : []),
    ...(inbox.historyAvailable ? [view("done", "Done", CheckmarkCircle02Icon, null)] : []),
    // In flight sits beside the Inbox, in its activity (features/swarms/in-flight-page.tsx).
    {
      key: "in-flight",
      label: "In flight",
      icon: <HugeiconsIcon icon={AirplaneTakeOff01Icon} strokeWidth={1.5} aria-hidden />,
      selected: here.inFlight,
      onOpen: () => void navigate(at.activity(IN_FLIGHT_PATH)),
    },
  ];
  const [open, toggle] = usePanelOpen("inbox-views", workspace.id, NONE);
  return <PanelTree label="Views" nodes={nodes} open={open} onToggle={toggle} />;
}

const NONE: readonly string[] = [];

/** The agents items came from, and the registered kinds with a "From" entry of their own (Routines). */
function useSenders() {
  const inbox = useInboxItems({ handled: "today" });
  const registeredRows = useRegisteredRows({ handled: null }).needsYou;
  return useMemo(() => {
    const byAgent = new Map<string, { id: string; name: string; agent: InboxItem["agent"]; count: number }>();
    for (const item of inbox.needsYou) {
      if (!item.agentId) continue;
      const entry = byAgent.get(item.agentId) ?? { id: item.agentId, name: item.agentName ?? item.agentId, agent: item.agent, count: 0 };
      entry.count++;
      byAgent.set(item.agentId, entry);
    }
    const byKind = new Map<string, { id: string; label: string; icon: NonNullable<RegisteredRow["kind"]["from"]>["icon"]; count: number }>();
    for (const row of registeredRows) {
      const from = row.kind.from;
      if (!from) continue;
      const entry = byKind.get(from.id) ?? { ...from, count: 0 };
      entry.count++;
      byKind.set(from.id, entry);
    }
    return {
      agents: [...byAgent.values()].sort((a, b) => b.count - a.count || a.name.localeCompare(b.name)),
      kinds: [...byKind.values()],
    };
  }, [inbox.needsYou, registeredRows]);
}

function FromRows() {
  const { workspace } = useActiveWorkspace();
  const navigate = useNavigate();
  const here = useInboxHere();
  const { agents, kinds } = useSenders();
  const nodes: PanelNode[] = [
    ...agents.map((agent) => ({
      key: `agent:${agent.id}`,
      label: agent.name,
      icon: <AgentLogo agent={agent.agent} size={16} builtInMark="sparkle" />,
      meta: <MetaCount value={agent.count} />,
      selected: here.search.from === agent.id,
      onOpen: () => void navigate({ ...at.inbox(), search: { from: agent.id } }),
    })),
    ...kinds.map((kind) => ({
      key: `kind:${kind.id}`,
      label: kind.label,
      icon: <HugeiconsIcon icon={kind.icon} strokeWidth={1.5} aria-hidden />,
      meta: <MetaCount value={kind.count} />,
      selected: here.search.from === kind.id,
      onOpen: () => void navigate({ ...at.inbox(), search: { from: kind.id } }),
    })),
  ];
  const [open, toggle] = usePanelOpen("inbox-from", workspace.id, NONE);
  return <PanelTree label="From" nodes={nodes} open={open} onToggle={toggle} />;
}

/** What needs the person, by teamspace; null for their own. */
function useByTeam() {
  const inbox = useInboxItems({ handled: "today" });
  const context = useInboxTeamContext();
  const { teams } = useTaskTeams();
  return useMemo(() => {
    const grouped = groupByTeamspace(teams, [], inbox.needsYou, (item) => {
      const team = inboxItemTeam(item, context);
      return team ? { teamId: team, projectId: null } : null;
    });
    return { teams: grouped.teams, personal: grouped.outside.length, loaded: inbox.loaded };
  }, [teams, inbox.needsYou, inbox.loaded, context]);
}

/**
 * Each teamspace: its items in the Inbox (`?team=`), with how many need the person. A row, not a
 * folder: the Inbox lists items, not places, so a teamspace has nothing to open inside.
 */
function TeamspacesRows() {
  const { workspace } = useActiveWorkspace();
  const navigate = useNavigate();
  const here = useInboxHere();
  const { loading } = useTaskTeams();
  const byTeam = useByTeam();
  const nodes = teamspaceNodes(byTeam.teams, {
    item: () => ({ key: "", label: "", icon: null }),
    project: () => ({ key: "", label: "", icon: null }),
    teamMeta: (group) => (byTeam.loaded ? <MetaCount value={group.count} /> : null),
    teamOpen: (team) => () => void navigate({ ...at.inbox(), search: { team: team.id } }),
    teamSelected: (team) => here.search.team === team.id && !here.inFlight,
  }).map(({ children: _children, empty: _empty, ...row }) => row);
  const [open, toggle] = usePanelOpen("inbox-teams", workspace.id, NONE);
  return <PanelTree label="Team Folders" nodes={nodes} open={open} onToggle={toggle} loading={loading} />;
}

function PersonalRows() {
  const { workspace } = useActiveWorkspace();
  const navigate = useNavigate();
  const here = useInboxHere();
  const byTeam = useByTeam();
  const nodes: PanelNode[] = [
    {
      key: "just-you",
      label: "Just you",
      icon: <HugeiconsIcon icon={UserIcon} strokeWidth={1.5} aria-hidden />,
      meta: byTeam.loaded ? <MetaCount value={byTeam.personal} /> : null,
      muted: byTeam.loaded && byTeam.personal === 0,
      selected: here.search.team === JUST_YOU && !here.inFlight,
      onOpen: () => void navigate({ ...at.inbox(), search: { team: JUST_YOU } }),
    },
  ];
  const [open, toggle] = usePanelOpen("inbox-personal", workspace.id, NONE);
  return <PanelTree label="Private" nodes={nodes} open={open} onToggle={toggle} />;
}

const INBOX_SECTIONS: readonly SidePanelSection[] = [
  { id: "views", label: "Views", Body: ViewsRows },
  {
    id: "from",
    label: "From",
    Body: FromRows,
    useVisible: () => {
      const { agents, kinds } = useSenders();
      return agents.length + kinds.length > 0;
    },
  },
  {
    id: "teamspaces",
    label: "Team Folders",
    Body: TeamspacesRows,
    useLatest: () => {
      const inbox = useInboxItems({ handled: "today" });
      return inbox.needsYou.reduce<number | null>((latest, item) => Math.max(latest ?? 0, Date.parse(item.at) || 0), null);
    },
  },
  {
    id: "personal",
    label: "Private",
    labelIcon: <HugeiconsIcon icon={SquareLock02Icon} strokeWidth={2} aria-label="Only you" className="size-3 shrink-0" />,
    Body: PersonalRows,
  },
];
