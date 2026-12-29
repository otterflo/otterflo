import { useQueryClient, useSuspenseQuery } from "@tanstack/react-query";
import { setStoragePerson } from "@/lib/person-storage";
import { CatchBoundary, Navigate, Outlet, useMatches, useNavigate, useParams, useRouterState } from "@tanstack/react-router";
import { useEffect, useMemo, useState } from "react";
import { ResizeHandle } from "@otterflo/ui/components/resize-handle";
import { SidebarProvider } from "@otterflo/ui/components/sidebar";
import { matchesShortcut } from "@otterflo/ui/lib/shortcuts";
import { cn } from "@otterflo/ui/lib/utils";
import { ChatBeside } from "@/features/chats/beside/chat-beside";
import { usePanelRoom } from "@/features/chats/beside/panel-room";
import { ItemTips } from "@/features/chats/item-cards/item-tip";
import { PanelError } from "@/features/side-panel/panel-state";
import { rememberWorkspace } from "@/features/workspaces/last-workspace";
import { SuspendedBanner } from "@/features/workspaces/suspended-banner";
import { useWorkspaceTab } from "@/features/workspaces/tab-identity";
import { meQuery, queryKeys } from "@/lib/api/queries";
import type { Me, WorkspaceSummary } from "@/lib/api/types";
import { ActiveWorkspaceContext, type ActiveWorkspace } from "@/lib/api/use-workspace";
import { authClient } from "@/lib/auth/auth-client";
import { at } from "@/lib/links";
import { WorkspaceStorageProvider } from "@/lib/storage/workspace-storage";
import { activeActivityId, type ActivityDefinition } from "./activity";
import { AppLinksProvider } from "./app-links";
import { CommandPalette } from "./command-palette";
import { CommandPaletteContext, paletteOpening, takePaletteRequest, usePaletteRequest, type CommandPaletteControls } from "./command-palette-state";
import { FrameParts } from "./frame-parts";
import { useHomePage } from "./home-page";
import { LeftMenu } from "./left-menu";
import { menuClick, useMenuApps, type MenuClick } from "./menu";
import { tryAgain } from "./no-page";
import { PageSaid, ToThePage } from "./page-said";
import type { RowPlace } from "./row-place";
import { SidePanelControlContext, SidePanelHeader } from "./side-panel-header";
import { useNarrowWindowKey, useSidePanelOpen } from "./side-panel-open";
import { SIDE_PANEL_WIDTH, useSidePanelWidth } from "./side-panel-width";
import { useRegisterSidePanel, type PanelControl } from "./layout-store";
import { CurrentActivityContext } from "./open-item";
import { activities, commandSources, menu, paletteSearch, slots, statusItems } from "./registry";
import { WorkspaceRuntimeProvider } from "./runtime/workspace-runtime";
import { ShellSlotsContext } from "./slots";
import { DevTrafficLights, PaneEdgesProvider } from "./window-chrome";
import { RowSigns, WorkspaceRow } from "./workspace-row";

/**
 * The signed-in frame of `/w/{slug}` (every board from W03 on): the page, with no title bar (each
 * pane's top row is the window's top, ./window-chrome.tsx), the workspace's storage session and
 * live state, and the ⌘K palette, which is search too (a `/search` link opens it over Home). The
 * workspace is the one in the URL (contracts/web-addresses.md), so each tab acts in its own. ⌘K
 * opens the palette and ⌘, settings.
 */
export function AppFrame({ workspaceId }: { workspaceId: string }) {
  const { data: me } = useSuspenseQuery(meQuery());
  const workspace = me.workspaces.find((item) => item.id === workspaceId);
  // Left or removed meanwhile: `/` finds where to go.
  if (!workspace) return <Navigate to="/" replace />;
  return <WorkspaceFrame me={me} workspace={workspace} />;
}

/**
 * Keeps the rest in step with the workspace in the URL: the tab's title and icon (W91a), where `/`
 * goes next time, Better Auth's active workspace for anything that still reads it, and the
 * address itself when the workspace's slug changes.
 */
function useWorkspaceInUrl(me: Me, workspace: WorkspaceSummary): void {
  const queryClient = useQueryClient();
  const navigate = useNavigate();
  const params = useParams({ strict: false }) as { workspace?: string };
  useWorkspaceTab(workspace);

  useEffect(() => {
    rememberWorkspace(workspace.id);
  }, [workspace.id]);

  useEffect(() => {
    if (me.activeWorkspaceId === workspace.id) return;
    // Requests name their workspace, so this is only for `/v1/me` and older clients.
    void authClient.organization.setActive({ organizationId: workspace.id }).then((result) => {
      if (result.error) return;
      queryClient.setQueryData<Me>(queryKeys.me, (previous) => (previous ? { ...previous, activeWorkspaceId: workspace.id } : previous));
    });
  }, [workspace.id]);

  // Renamed here or by someone else: the same page under the new address.
  useEffect(() => {
    if (!params.workspace || params.workspace === workspace.slug) return;
    void navigate({
      to: ".",
      params: (previous: Record<string, string>) => ({ ...previous, workspace: workspace.slug }),
      search: true,
      hash: true,
      replace: true,
    });
  }, [params.workspace, workspace.slug, navigate]);
}

function WorkspaceFrame({ me, workspace }: { me: Me; workspace: WorkspaceSummary }) {
  // Before any screen reads what this device kept: it's kept per person (lib/person-storage.ts).
  setStoragePerson(me.user.id);
  // One choice of workspace per render, shared by the storage session and every screen.
  const active = useMemo<ActiveWorkspace>(() => ({ me, workspace }), [me, workspace]);
  useWorkspaceInUrl(me, workspace);
  const navigate = useNavigate();
  const [palette, setPalette] = useState(() => ({ open: false, opening: paletteOpening() }));
  // The activity the tab shows: where chips, links, rows, ⌘K and notices open things (./open-item.ts).
  const activity = useRouterState({ select: (router) => activeActivityId(router.matches) });

  const controls = useMemo<CommandPaletteControls>(
    () => ({
      open: (query, options) => setPalette({ open: true, opening: paletteOpening(query, options) }),
      close: () => setPalette((previous) => ({ ...previous, open: false })),
    }),
    [],
  );

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.defaultPrevented) return;
      if (matchesShortcut(event, "mod+k")) {
        event.preventDefault();
        setPalette((previous) => ({ open: !previous.open, opening: previous.open ? previous.opening : paletteOpening() }));
      } else if (matchesShortcut(event, "mod+,")) {
        event.preventDefault();
        void navigate(at.settings());
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [navigate]);

  // A `/search` link (features/search/route.ts) asked for the palette on its way to Home.
  const request = usePaletteRequest();
  useEffect(() => {
    if (!request) return;
    const opening = takePaletteRequest(workspace.slug);
    if (opening) setPalette({ open: true, opening });
  }, [request, workspace.slug]);

  return (
    <ActiveWorkspaceContext value={active}>
      <WorkspaceStorageProvider workspaceId={workspace.id}>
        <WorkspaceRuntimeProvider workspaceId={workspace.id}>
          <ShellSlotsContext value={slots}>
            <CurrentActivityContext value={activity}>
              <AppLinksProvider>
                <CommandPaletteContext value={controls}>
                  {/* Clipped, not hidden: nothing (a tab scrolled into view, a wide pane for a moment) can scroll the frame sideways. */}
                  <div className="flex h-svh flex-col overflow-clip bg-background text-foreground">
                    <ToThePage />
                    {workspace.suspended ? <SuspendedBanner name={workspace.name} /> : null}
                    <div className="flex min-h-0 flex-1 flex-col">
                      <Outlet />
                    </div>
                  </div>
                  <PageSaid />
                  <DevTrafficLights />
                  <ItemTips />
                  <CommandPalette
                    sources={commandSources}
                    search={paletteSearch}
                    open={palette.open}
                    opening={palette.opening}
                    onOpenChange={(open) => setPalette((previous) => ({ ...previous, open }))}
                  />
                  <FrameParts parts={slots.overlays} />
                </CommandPaletteContext>
              </AppLinksProvider>
            </CurrentActivityContext>
          </ShellSlotsContext>
        </WorkspaceRuntimeProvider>
      </WorkspaceStorageProvider>
    </ActiveWorkspaceContext>
  );
}

/**
 * The shell: the left menu and the open section's side panel over the workspace row, and the page
 * beside them, from the window's top to its bottom (there's no title bar or status bar). ⌘B, or
 * clicking the open section again, hides and shows the side panel. Its right edge drags to resize it
 * (one width for every section, kept on this device); a double-click puts it back to 270px.
 *
 * A section doesn't need to be in the menu for any of this: its pages and its side panel show here
 * all the same (./registry.ts, `activities`).
 */
export function ShellLayout() {
  const matches = useMatches();
  const activeId = activeActivityId(matches);
  const active = activities.find((activity) => activity.id === activeId) ?? null;
  const SidePanel = active?.sidePanel;
  const panelWidth = useSidePanelWidth();
  // With a chat beside the page there may be no room for it: then it steps aside, or lies over the page.
  const { open: sidePanelOpen, set: setSidePanelOpen, toggle: toggleSidePanel, over } = usePanelRoom(useSidePanelOpen(Boolean(SidePanel)), panelWidth.width);
  useNarrowWindowKey(toggleSidePanel);
  // The same control serves the panel's header, the page's top row while it's hidden, and the layout menu.
  const sidePanelControl = useMemo<PanelControl | null>(
    () => (SidePanel ? { id: "side", label: "Side panel", place: "side", open: sidePanelOpen, toggle: toggleSidePanel, shortcut: "mod+b" } : null),
    [Boolean(SidePanel), sidePanelOpen, toggleSidePanel],
  );
  useRegisterSidePanel(sidePanelControl);
  /** It has its own place between the menu and the page. */
  const sidePanelShown = Boolean(SidePanel && sidePanelOpen && !over);
  const { hidden } = useMenuApps();
  const home = useHomePage();
  /** The open section, clicked again in the left menu (./menu.ts says what that does). */
  const openAgain = (section: ActivityDefinition): MenuClick => {
    const click = menuClick({ open: true, sidePanel: Boolean(section.sidePanel), awayFromHome: section.path === "/" && home.isAway() });
    if (click === "home") home.go();
    if (click === "panel") toggleSidePanel();
    return click;
  };
  // The row's signs stand at its right, or over the square while the panel is hidden: once either way.
  const place: RowPlace = sidePanelShown ? "row" : "column";
  const signs = <RowSigns place={place} statuses={statusItems} />;

  return (
    <SidebarProvider open={sidePanelOpen} onOpenChange={setSidePanelOpen} className="min-h-0 flex-1 flex-col">
      <div className="flex min-h-0 flex-1 overflow-clip">
        {/* The left column: the left menu and the side panel, over the workspace row across both. */}
        <div className="relative flex min-h-0 shrink-0 flex-col bg-sidebar">
          <div className="flex min-h-0 flex-1">
            <LeftMenu menu={menu} openId={activeId} hidden={hidden} onOpenAgain={openAgain} footer={place === "column" ? signs : null} />
            {SidePanel && sidePanelOpen ? (
              <aside
                aria-label={active.label}
                // The container the rows in it measure (docs/design.md, "Shared parts").
                className={cn(
                  "@container/panel flex shrink-0 flex-col bg-sidebar text-sidebar-foreground",
                  over && "absolute inset-y-0 left-full z-30 border-r border-border shadow-popover",
                )}
                // The line at its right counts to its width. It is the resize handle's, or its own while it lies over the page.
                style={{ width: over ? panelWidth.width : panelWidth.width - 1 }}
              >
                <SidePanelControlContext value={sidePanelControl}>
                  <CatchBoundary getResetKey={() => activeId} errorComponent={SidePanelFailed}>
                    <SidePanel />
                  </CatchBoundary>
                </SidePanelControlContext>
              </aside>
            ) : null}
          </div>
          <WorkspaceRow place={place}>{place === "row" ? signs : null}</WorkspaceRow>
        </div>
        {sidePanelShown ? (
          <ResizeHandle
            label="Resize the side panel"
            value={panelWidth.width}
            min={SIDE_PANEL_WIDTH.min}
            max={SIDE_PANEL_WIDTH.max}
            onResize={panelWidth.drag}
            onReset={panelWidth.reset}
          />
        ) : null}
        {/* With the side panel hidden, the page's top row is beside the left menu (and the Mac's traffic lights). */}
        <SidePanelControlContext value={over && sidePanelControl ? { ...sidePanelControl, open: false, covered: true } : sidePanelControl}>
          <PaneEdgesProvider left={!sidePanelShown} right>
            <ChatBeside>
              <Outlet />
            </ChatBeside>
          </PaneEdgesProvider>
        </SidePanelControlContext>
      </div>
    </SidebarProvider>
  );
}

/** A section's side panel failed: its name and its buttons stay, and so do the page and the rest of the frame. */
function SidePanelFailed() {
  const activeId = activeActivityId(useMatches());
  return (
    <>
      <SidePanelHeader>{activities.find((activity) => activity.id === activeId)?.label}</SidePanelHeader>
      <PanelError what="this panel" onRetry={tryAgain} />
    </>
  );
}
