import { Outlet, useMatches, useNavigate } from "@tanstack/react-router";
import { useCallback, useEffect, useMemo, useState } from "react";
import { ResizeHandle } from "@otterflo/ui/components/resize-handle";
import { SidebarProvider } from "@otterflo/ui/components/sidebar";
import { StatusBar, StatusBarGroup } from "@otterflo/ui/components/status-bar";
import { matchesShortcut } from "@otterflo/ui/lib/shortcuts";
import { ActiveWorkspaceContext, useActiveWorkspaceQuery, type ActiveWorkspace } from "@/lib/api/use-workspace";
import { isBoolean, isNumber, useStoredState } from "@/lib/local-storage";
import { WorkspaceStorageProvider } from "@/lib/storage/workspace-storage";
import { AccountMenu } from "./account-menu";
import { activeActivityId } from "./activity";
import { ActivityBar } from "./activity-bar";
import { CommandPalette } from "./command-palette";
import { CommandPaletteContext, type CommandPaletteControls } from "./command-palette-state";
import { HelpMenu } from "./help-menu";
import { useRegisterSidePanel } from "./layout-store";
import { activities, commandSources, slots, statusItems } from "./registry";
import { WorkspaceRuntimeProvider } from "./runtime/workspace-runtime";
import { ShellSlotsContext } from "./slots";
import { clampSidePanelWidth, SIDE_PANEL_WIDTH } from "./split-view";
import { TitleBar } from "./title-bar";

/**
 * The signed-in frame (every board from W03 on): the title bar over the page, the workspace's
 * storage session and live state, and the ⌘K palette. ⌘K opens the palette and ⌘, settings.
 */
export function AppFrame() {
  const { me, workspace } = useActiveWorkspaceQuery();
  // One choice of workspace per render, shared by the storage session and every screen.
  const active = useMemo<ActiveWorkspace>(() => ({ me, workspace }), [me, workspace]);
  const navigate = useNavigate();
  const [palette, setPalette] = useState({ open: false, query: "" });

  const controls = useMemo<CommandPaletteControls>(
    () => ({
      open: (query = "") => setPalette({ open: true, query }),
      close: () => setPalette((previous) => ({ ...previous, open: false })),
    }),
    [],
  );

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.defaultPrevented) return;
      if (matchesShortcut(event, "mod+k")) {
        event.preventDefault();
        setPalette((previous) => ({ open: !previous.open, query: "" }));
      } else if (matchesShortcut(event, "mod+,")) {
        event.preventDefault();
        void navigate({ to: "/settings" });
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [navigate]);

  return (
    <ActiveWorkspaceContext value={active}>
      <WorkspaceStorageProvider workspaceId={workspace.id}>
        <WorkspaceRuntimeProvider workspaceId={workspace.id}>
          <ShellSlotsContext value={slots}>
            <CommandPaletteContext value={controls}>
              <div className="flex h-svh flex-col overflow-hidden bg-background text-foreground">
                <TitleBar />
                <div className="flex min-h-0 flex-1 flex-col">
                  <Outlet />
                </div>
              </div>
              <CommandPalette
                sources={commandSources}
                open={palette.open}
                initialQuery={palette.query}
                onOpenChange={(open) => setPalette((previous) => ({ ...previous, open }))}
              />
              {slots.overlays.map((Overlay, index) => (
                <Overlay key={index} />
              ))}
            </CommandPaletteContext>
          </ShellSlotsContext>
        </WorkspaceRuntimeProvider>
      </WorkspaceStorageProvider>
    </ActiveWorkspaceContext>
  );
}

/**
 * The shell (W04): the activity bar, the open activity's side panel, its main view and the
 * status bar. ⌘B, or clicking the open activity again, hides and shows the side panel. Its right
 * edge drags to resize it (one width for every activity, kept on this device); a double-click
 * puts it back to 260px.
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
  // The title bar's side panel button (W78), for activities with a side panel.
  useRegisterSidePanel(
    SidePanel ? { id: "side", label: "Side panel", place: "side", open: sidePanelOpen, toggle: toggleSidePanel, shortcut: "mod+b" } : null,
  );

  return (
    <SidebarProvider open={sidePanelOpen} onOpenChange={setSidePanelOpen} className="min-h-0 flex-1 flex-col">
      <div className="flex min-h-0 flex-1">
        <ActivityBar
          activities={activities}
          activeId={activeId}
          onToggleSidePanel={() => setSidePanelOpen((open) => !open)}
          footer={
            <>
              <HelpMenu />
              <AccountMenu />
            </>
          }
        />
        {SidePanel && sidePanelOpen ? (
          <>
            <aside
              aria-label={active.label}
              className="flex shrink-0 flex-col bg-sidebar text-sidebar-foreground"
              style={{ width: sidePanelWidth }}
            >
              <SidePanel />
            </aside>
            <ResizeHandle
              label="Resize the side panel"
              value={sidePanelWidth}
              min={SIDE_PANEL_WIDTH.min}
              max={SIDE_PANEL_WIDTH.max}
              onResize={(delta) => setStoredWidth((previous) => clampSidePanelWidth(clampSidePanelWidth(previous) + delta))}
              onReset={() => setStoredWidth(SIDE_PANEL_WIDTH.default)}
            />
          </>
        ) : null}
        <main className="flex min-w-0 flex-1 flex-col">
          <Outlet />
        </main>
        {slots.asides?.map((Aside, index) => (
          <Aside key={index} />
        ))}
      </div>
      <StatusBar>
        <StatusBarGroup>
          {statusItems.start.map((Item, index) => (
            <Item key={index} />
          ))}
        </StatusBarGroup>
        <StatusBarGroup>
          {statusItems.end.map((Item, index) => (
            <Item key={index} />
          ))}
        </StatusBarGroup>
      </StatusBar>
    </SidebarProvider>
  );
}
