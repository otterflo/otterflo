import type { ReactNode } from "react";
import { Button } from "@otterflo/ui/components/button";
import { Kbd, useKbdPlatform } from "@otterflo/ui/components/kbd";
import { SidebarHeader, SidebarTitle } from "@otterflo/ui/components/sidebar";
import { Tooltip, TooltipContent, TooltipTrigger } from "@otterflo/ui/components/tooltip";
import { HugeiconsIcon, Search01Icon } from "@otterflo/ui/lib/icons";
import { formatShortcut } from "@otterflo/ui/lib/shortcuts";
import { cn } from "@otterflo/ui/lib/utils";
import { useCommandPalette } from "./command-palette-state";
import { PanelToggle } from "./layout-controls";
import { useLayoutState } from "./layout-store";
import { hasTrafficLights, TRAFFIC_LIGHTS_INSET, windowDragRegion } from "./window-chrome";

/**
 * A side panel's header row (2026-12-08, in place of the title bar): the panel's title and its own
 * actions, then search (⌘K) and the button that hides the side panel (⌘B) at the right edge. In
 * the Otterflo app the row moves the window; on the Mac it starts clear of the traffic lights.
 * `children` is what the header held before: the title, then the actions.
 */
export function SidePanelHeader({ children, className }: { children: ReactNode; className?: string }) {
  const { sidePanel } = useLayoutState();
  const lights = hasTrafficLights();
  return (
    <SidebarHeader {...windowDragRegion()} className={cn(lights && "select-none", className)} style={lights ? { paddingLeft: TRAFFIC_LIGHTS_INSET } : undefined}>
      <SidebarTitle className="gap-0.5">
        <div className="flex min-w-0 flex-1 items-center justify-between gap-2">{children}</div>
        <SearchButton />
        {sidePanel ? <PanelToggle control={sidePanel} /> : null}
      </SidebarTitle>
    </SidebarHeader>
  );
}

/** Opens the ⌘K palette, as the activity bar's Search does for its page. */
function SearchButton() {
  const palette = useCommandPalette();
  const platform = useKbdPlatform();
  return (
    <Tooltip>
      <TooltipTrigger
        render={
          <Button
            variant="ghost"
            size="icon-sm"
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
