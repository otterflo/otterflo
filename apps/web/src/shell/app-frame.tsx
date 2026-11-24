import { Outlet, useMatches, useNavigate } from "@tanstack/react-router";
import { useEffect, useMemo, useState } from "react";
import { SidebarProvider } from "@otterflo/ui/components/sidebar";
import { StatusBar, StatusBarGroup } from "@otterflo/ui/components/status-bar";
import { matchesShortcut } from "@otterflo/ui/lib/shortcuts";
import { ActiveWorkspaceContext, useActiveWorkspaceQuery, type ActiveWorkspace } from "@/lib/api/use-workspace";
import { isBoolean, useStoredState } from "@/lib/local-storage";
import { WorkspaceStorageProvider } from "@/lib/storage/workspace-storage";
import { activeActivityId } from "./activity";
import { ActivityBar } from "./activity-bar";
import { CommandPalette } from "./command-palette";
import { CommandPaletteContext, type CommandPaletteControls } from "./command-palette-state";
import { activities, commandSources, slots, statusItems } from "./registry";
import { WorkspaceRuntimeProvider } from "./runtime/workspace-runtime";
import { ShellSlotsContext } from "./slots";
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
 * status bar. ⌘B, or clicking the open activity again, hides and shows the side panel.
 */
export function ShellLayout() {
  const matches = useMatches();
  const activeId = activeActivityId(matches);
  const active = activities.find((activity) => activity.id === activeId) ?? null;
  const [sidePanelOpen, setSidePanelOpen] = useStoredState("otterflo.shell.side-panel", true, isBoolean);
  const SidePanel = active?.sidePanel;

  return (
    <SidebarProvider open={sidePanelOpen} onOpenChange={setSidePanelOpen} className="min-h-0 flex-1 flex-col">
      <div className="flex min-h-0 flex-1">
        <ActivityBar activities={activities} activeId={activeId} onToggleSidePanel={() => setSidePanelOpen((open) => !open)} />
        {SidePanel && sidePanelOpen ? (
          <aside
            aria-label={active.label}
            className="flex w-[260px] shrink-0 flex-col border-r border-border bg-sidebar text-sidebar-foreground"
          >
            <SidePanel />
          </aside>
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
