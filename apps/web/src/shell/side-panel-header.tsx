import { useContext, type ReactNode } from "react";
import { Button } from "@otterflo/ui/components/button";
import { Kbd, useKbdPlatform } from "@otterflo/ui/components/kbd";
import { SidebarHeader, SidebarTitle } from "@otterflo/ui/components/sidebar";
import { Tooltip, TooltipContent, TooltipTrigger } from "@otterflo/ui/components/tooltip";
import { HugeiconsIcon, MoreHorizontalIcon, Search01Icon } from "@otterflo/ui/lib/icons";
import { DropdownMenu, DropdownMenuContent, DropdownMenuTrigger } from "@otterflo/ui/components/dropdown-menu";
import { formatShortcut } from "@otterflo/ui/lib/shortcuts";
import { cn } from "@otterflo/ui/lib/utils";
import { useCommandPalette } from "./command-palette-state";
import { PanelToggle } from "./layout-controls";
import { panelToggleInset, SidePanelControlContext, TRAFFIC_LIGHTS_INSET, windowChrome, windowDragRegion } from "./window-chrome";

// The panel's control and its reopen button live with the window chrome (WindowDragRow uses them).
export { LeadingPanelToggle, SidePanelControlContext } from "./window-chrome";

/**
 * A side panel's header row (2026-12-08, in place of the title bar): the activity's name and its
 * own actions, then ··· with the panel's view actions (`menu`: expand, collapse, refresh…; left out
 * when it has none), then search (⌘K) at the right edge. The panel button sits before the title, in
 * the desktop app (clear of the traffic lights) and in a browser alike (the founder, 2026-12-13).
 * Empty space in the row moves the window in the desktop app.
 */
export function SidePanelHeader({ children, menu, className }: { children: ReactNode; menu?: ReactNode; className?: string }) {
  const desktop = windowChrome() !== "browser";
  const control = useContext(SidePanelControlContext);
  const toggle = control?.open;
  return (
    <SidebarHeader
      {...windowDragRegion()}
      className={cn("shadow-[inset_0_-1px_0_var(--border)]", desktop && "select-none", className)}
      style={{ paddingLeft: toggle ? panelToggleInset() : TRAFFIC_LIGHTS_INSET }}
    >
      {/* The button where a closed panel's reopen button is too (panelToggleInset), so it never moves. */}
      <SidebarTitle className={cn("h-10 gap-1.5", toggle && "pl-0")}>
        {toggle ? <PanelToggle control={control} className="size-7" /> : null}
        <div className="flex min-w-0 flex-1 items-center justify-between gap-2">{children}</div>
        {/* The panel's view actions (expand, collapse, refresh…); search stays at the right edge either way. */}
        {menu ? <ViewMenu>{menu}</ViewMenu> : null}
        <SearchButton />
      </SidebarTitle>
    </SidebarHeader>
  );
}

/** ··· with the panel's view actions, before search. */
function ViewMenu({ children }: { children: ReactNode }) {
  return (
    <DropdownMenu>
      <Tooltip>
        <TooltipTrigger
          render={
            <DropdownMenuTrigger
              render={<Button variant="ghost" size="icon" aria-label="View options" className="text-muted-foreground hover:text-foreground" />}
            />
          }
        >
          <HugeiconsIcon icon={MoreHorizontalIcon} strokeWidth={1.5} />
        </TooltipTrigger>
        <TooltipContent>View options</TooltipContent>
      </Tooltip>
      <DropdownMenuContent align="end" className="w-56">
        {children}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

/** Opens the ⌘K palette: quick-open and search, with filters, answers and a preview. */
function SearchButton() {
  const palette = useCommandPalette();
  const platform = useKbdPlatform();
  return (
    <Tooltip>
      <TooltipTrigger
        render={
          <Button
            variant="ghost"
            size="icon"
            aria-label="Search"
            aria-keyshortcuts={formatShortcut("mod+k", platform)}
            onClick={() => palette.open()}
            className="text-muted-foreground hover:text-foreground"
          />
        }
      >
        <HugeiconsIcon icon={Search01Icon} strokeWidth={1.5} />
      </TooltipTrigger>
      <TooltipContent className="flex items-center gap-2">
        Search
        <Kbd keys="mod+k" size="xs" variant="quiet" />
      </TooltipContent>
    </Tooltip>
  );
}
