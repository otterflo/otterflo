import { useQueryClient, useSuspenseQuery } from "@tanstack/react-query";
import { setStoragePerson } from "@/lib/person-storage";
import { Navigate, Outlet, useMatches, useNavigate, useParams, useRouterState } from "@tanstack/react-router";
import { useCallback, useEffect, useMemo, useState } from "react";
import { ResizeHandle } from "@otterflo/ui/components/resize-handle";
import { SidebarProvider } from "@otterflo/ui/components/sidebar";
import { matchesShortcut } from "@otterflo/ui/lib/shortcuts";
import { ItemTips } from "@/features/chats/item-cards/item-tip";
import { rememberWorkspace } from "@/features/workspaces/last-workspace";
import { SuspendedBanner } from "@/features/workspaces/suspended-banner";
import { useWorkspaceTab } from "@/features/workspaces/tab-identity";
import { meQuery, queryKeys } from "@/lib/api/queries";
import type { Me, WorkspaceSummary } from "@/lib/api/types";
import { ActiveWorkspaceContext, type ActiveWorkspace } from "@/lib/api/use-workspace";
import { authClient } from "@/lib/auth/auth-client";
import { at } from "@/lib/links";
import { isBoolean, isNumber, useStoredState } from "@/lib/local-storage";
import { WorkspaceStorageProvider } from "@/lib/storage/workspace-storage";
import { RunningActivityItem } from "@/features/runs/running-popover";
import { activeActivityId } from "./activity";
import { AppLinksProvider } from "./app-links";
import { ActivityBar } from "./activity-bar";
import { CommandPalette } from "./command-palette";
import { CommandPaletteContext, paletteOpening, takePaletteRequest, usePaletteRequest, type CommandPaletteControls } from "./command-palette-state";
import { HelpMenu } from "./help-menu";
import { ShellFooter } from "./side-panel-footer";
import { SidePanelControlContext } from "./side-panel-header";
import { useRegisterSidePanel, type PanelControl } from "./layout-store";
import { CurrentActivityContext } from "./open-item";
import { activities, commandSources, paletteSearch, slots, statusItems } from "./registry";
import { WorkspaceRuntimeProvider } from "./runtime/workspace-runtime";
import { ShellSlotsContext } from "./slots";
import { clampSidePanelWidth, SIDE_PANEL_WIDTH } from "./split-view";
import { DevTrafficLights, PaneEdgesProvider } from "./window-chrome";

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
                    {workspace.suspended ? <SuspendedBanner name={workspace.name} /> : null}
                    <div className="flex min-h-0 flex-1 flex-col">
                      {/* A page in place of the shell (Settings) touches the window's right edge. */}
                      <PaneEdgesProvider left={false} right>
                        <Outlet />
                      </PaneEdgesProvider>
                    </div>
                  </div>
                  <DevTrafficLights />
                  <ItemTips />
                  <CommandPalette
                    sources={commandSources}
                    search={paletteSearch}
                    open={palette.open}
                    opening={palette.opening}
                    onOpenChange={(open) => setPalette((previous) => ({ ...previous, open }))}
                  />
                  {slots.overlays.map((Overlay, index) => (
                    <Overlay key={index} />
                  ))}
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
 * The shell (W04): the activity bar and the open activity's side panel over one footer row
 * across both (the workspace menu, statuses and help), and the main view, from the window's top
 * to its bottom (there's no title bar or status bar). ⌘B, or clicking the open activity
 * again, hides and shows the side panel. Its right edge drags to resize it (one width for every
 * activity, kept on this device); a double-click puts it back to 280px (wide enough for file names
 * at 14px).
 */
export function ShellLayout() {
  const matches = useMatches();
  const activeId = activeActivityId(matches);
  const active = activities.find((activity) => activity.id === activeId) ?? null;
  const [sidePanelOpen, setSidePanelOpen] = useStoredState("otterflo.shell.side-panel", true, isBoolean);
  const SidePanel = active?.sidePanel;
  const [storedWidth, setStoredWidth] = useStoredState("otterflo.shell.side-panel-width", SIDE_PANEL_WIDTH.default, isNumber);
  const sidePanelWidth = clampSidePanelWidth(storedWidth);
  const toggleSidePanel = useCallback(() => setSidePanelOpen((open) => !open), [setSidePanelOpen]);
  // The same control serves the activity bar, the Mac panel header and the layout menu.
  const sidePanelControl = useMemo<PanelControl | null>(
    () => (SidePanel ? { id: "side", label: "Side panel", place: "side", open: sidePanelOpen, toggle: toggleSidePanel, shortcut: "mod+b" } : null),
    [Boolean(SidePanel), sidePanelOpen, toggleSidePanel],
  );
  useRegisterSidePanel(sidePanelControl);
  const sidePanelShown = Boolean(SidePanel && sidePanelOpen);

  return (
    <SidebarProvider open={sidePanelOpen} onOpenChange={setSidePanelOpen} className="min-h-0 flex-1 flex-col">
      <div className="flex min-h-0 flex-1 overflow-clip">
        {/* The left column: the activity bar and the side panel, over one footer row across both. */}
        <div className="flex min-h-0 shrink-0 flex-col bg-sidebar">
          <div className="flex min-h-0 flex-1">
            <ActivityBar
              activities={activities}
              activeId={activeId}
              onToggleSidePanel={() => setSidePanelOpen((open) => !open)}
              footer={
                <>
                  {/* Every agent at work and every change waiting for Keep (features/runs). */}
                  <RunningActivityItem />
                  {/* The footer row has these at its right while the side panel shows; with it hidden, they're here. */}
                  {sidePanelShown ? null : (
                    <>
                      {statusItems.map((Item, index) => (
                        <Item key={index} />
                      ))}
                      <HelpMenu />
                    </>
                  )}
                </>
              }
            />
            {SidePanel && sidePanelOpen ? (
              <aside
                aria-label={active.label}
                className="flex shrink-0 flex-col bg-sidebar text-sidebar-foreground"
                style={{ width: sidePanelWidth }}
              >
                <SidePanelControlContext value={sidePanelControl}>
                  <SidePanel />
                </SidePanelControlContext>
              </aside>
            ) : null}
          </div>
          <ShellFooter expanded={sidePanelShown} statusItems={statusItems} />
        </div>
        {sidePanelShown ? (
          <ResizeHandle
            label="Resize the side panel"
            value={sidePanelWidth}
            min={SIDE_PANEL_WIDTH.min}
            max={SIDE_PANEL_WIDTH.max}
            onResize={(delta) => setStoredWidth((previous) => clampSidePanelWidth(clampSidePanelWidth(previous) + delta))}
            onReset={() => setStoredWidth(SIDE_PANEL_WIDTH.default)}
          />
        ) : null}
        <main className="flex min-w-0 flex-1 flex-col">
          {/* With the side panel hidden, the page's top row is beside the activity bar (and the Mac's traffic lights). */}
          <SidePanelControlContext value={sidePanelControl}>
            <PaneEdgesProvider left={!sidePanelShown} right>
              <Outlet />
            </PaneEdgesProvider>
          </SidePanelControlContext>
        </main>
        {slots.asides?.map((Aside, index) => (
          <Aside key={index} />
        ))}
      </div>
    </SidebarProvider>
  );
}
