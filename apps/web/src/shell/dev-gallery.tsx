import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { useState, type ComponentType } from "react";
import { Alert02Icon, CloudOffIcon } from "@otterflo/ui/lib/icons";
import { TinyFaces } from "@/features/live/faces";
import { personSubject } from "@/features/live/presence-model";
import { AgentsAtWorkView } from "@/features/runs/running-popover";
import type { Me, WorkspaceSummary } from "@/lib/api/types";
import { ActiveWorkspaceContext } from "@/lib/api/use-workspace";
import type { ActivityDefinition } from "./activity";
import { HelpDialogs } from "./help-menu";
import { LeftMenu } from "./left-menu";
import type { MenuOrder } from "./menu";
import { menu } from "./registry";
import { WorkspaceRuntimeProvider } from "./runtime/workspace-runtime";
import { SIDE_PANEL_WIDTH } from "./side-panel-width";
import { StatusIcon } from "./status-icon";
import { SyncStatusView } from "./status-items";
import { RowSigns, WorkspaceRow } from "./workspace-row";

/** The app's own menu with a fixed Inbox count, so it draws without a workspace. */
function withInbox(count: number | null): MenuOrder {
  const counted = (section: ActivityDefinition) => (section.useBadge ? { ...section, useBadge: () => count } : section);
  return { top: menu.top.map(counted), bottom: menu.bottom.map(counted) };
}

const PEOPLE = [
  { userId: "u2", name: "Dana Brooks", color: 2, isMe: false },
  { userId: "u3", name: "Casey Reed", color: 5, isMe: false },
  { userId: "u4", name: "Riley Moore", color: 7, isMe: false },
].map(personSubject);

const People = () => (
  <StatusIcon label="3 here">
    <TinyFaces subjects={PEOPLE} size={14} edgeClassName="border-sidebar" />
  </StatusIcon>
);
const NotSynced = () => <SyncStatusView state={{ kind: "failed", count: 3 }} onRetry={() => {}} />;
const Conflict = () => <StatusIcon icon={Alert02Icon} tone="warning" label="1 conflict" />;
const Offline = () => <StatusIcon icon={CloudOffIcon} label="Offline, reconnecting" />;
const OneAgent = () => <AgentsAtWorkView summary={{ running: 1, waiting: 0 }} />;
const SixAgents = () => <AgentsAtWorkView summary={{ running: 6, waiting: 1 }} />;
const EVERYTHING = [NotSynced, Conflict, People, SixAgents];

const LONG_NAME = "Acme and everyone who works with it, in all of our offices";
const alex: Me["user"] = { id: "u1", email: "alex@acme.example", name: "Alex Morgan", image: null };

/** What a person is in: their workspace, and as many others as asked for. */
function signedIn(name: string, count: number): { me: Me; workspace: WorkspaceSummary } {
  const workspace: WorkspaceSummary = { id: "ws-gallery", name, slug: "acme", role: "owner", logo: null, color: null };
  const others = Array.from({ length: count - 1 }, (_, index): WorkspaceSummary => ({ ...workspace, id: `ws-${index + 2}`, slug: `acme-${index + 2}`, name: `Acme ${index + 2}`, role: "member" }));
  return { me: { user: alex, workspaces: [workspace, ...others], activeWorkspaceId: workspace.id }, workspace };
}

/** The frame's left column as ShellLayout draws it (./app-frame.tsx): the menu, a side panel of `panel` wide or none, and the workspace row. */
function Column({
  title,
  openId = "files",
  count = 2,
  hidden = [],
  height = 800,
  panel = null,
  name = "Acme",
  workspaces = 3,
  statuses = [],
}: {
  title: string;
  openId?: string;
  count?: number | null;
  hidden?: string[];
  height?: number;
  panel?: number | null;
  name?: string;
  workspaces?: number;
  statuses?: readonly ComponentType[];
}) {
  const place = panel === null ? "column" : "row";
  const signs = <RowSigns place={place} statuses={statuses} />;
  return (
    <ActiveWorkspaceContext value={signedIn(name, workspaces)}>
      <figure data-shot={title} className="flex flex-col gap-2" style={{ width: 70 + (panel ?? 60) }}>
        <figcaption className="truncate text-xs text-muted-foreground">{title}</figcaption>
        <div style={{ height }} className="flex overflow-hidden rounded-lg border border-border bg-background">
          <div className="flex min-h-0 shrink-0 flex-col bg-sidebar">
            <div className="flex min-h-0 flex-1">
              <LeftMenu menu={withInbox(count)} openId={openId} hidden={hidden} onOpenAgain={() => "panel"} footer={place === "column" ? signs : null} />
              {panel === null ? null : <div style={{ width: panel }} />}
            </div>
            <WorkspaceRow place={place}>{place === "row" ? signs : null}</WorkspaceRow>
          </div>
        </div>
      </figure>
    </ActiveWorkspaceContext>
  );
}

/** The left menu and the workspace row in every state, for review (dev only: router.tsx's devRoutes). */
export function FrameGallery() {
  const [queryClient] = useState(() => new QueryClient({ defaultOptions: { queries: { retry: false, staleTime: Infinity } } }));
  const { default: wide, min, max } = SIDE_PANEL_WIDTH;
  return (
    <QueryClientProvider client={queryClient}>
      <WorkspaceRuntimeProvider workspaceId="ws-gallery">
        <div className="flex min-h-svh flex-wrap items-start gap-6 bg-background px-8 py-8 text-foreground">
          <Column title="Home open" />
          <Column title="Inbox open, 12 new" openId="inbox" count={12} />
          <Column title="120 new" openId="chats" count={120} />
          <Column title="Settings open: nothing marked" openId="settings" count={null} />
          <Column title="Code taken out and open" openId="code" hidden={["code", "design"]} />
          <Column title="600px high" openId="history" height={600} />
          <Column title="450px high" openId="apps" height={450} />
          <Column title="600px high, everything at once" height={600} statuses={EVERYTHING} />
          <Column title="Nothing to say" height={600} panel={wide} />
          <Column title="An agent at work" height={600} panel={wide} statuses={[OneAgent]} />
          <Column title="Everything at once, a long name, 40 workspaces" height={600} panel={wide} name={LONG_NAME} workspaces={40} statuses={EVERYTHING} />
          <Column title="The narrowest panel" height={600} panel={min} name={LONG_NAME} statuses={EVERYTHING} />
          <Column title="The widest panel, offline" height={600} panel={max} name={LONG_NAME} statuses={[Offline, SixAgents]} />
          <Column title="Another script" height={600} panel={wide} name="株式会社アクメ東京本社デザイン部門と開発部門" statuses={[OneAgent]} />
        </div>
        <HelpDialogs />
      </WorkspaceRuntimeProvider>
    </QueryClientProvider>
  );
}
