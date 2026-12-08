import { useContext } from "react";
import { DropdownMenuSeparator, DropdownMenuTrigger } from "@otterflo/ui/components/dropdown-menu";
import { Tooltip, TooltipContent, TooltipTrigger } from "@otterflo/ui/components/tooltip";
import { ArrowDown01Icon, HugeiconsIcon } from "@otterflo/ui/lib/icons";
import type { WorkspaceSummary } from "@/lib/api/types";
import { ShellSlotsContext } from "./slots";
import { WorkspaceAvatar } from "./workspace-avatar";

/*
 * Where the workspace menu opens from (2026-12-08): the shell's footer row. While the side panel
 * shows, one button with the workspace's square, its name and ⌄, 8 in from the window's edge;
 * else the square alone, centered in the activity bar's 60 px column. Both open the same menu: switch workspace, settings, account, sign out, and the
 * workspace's own items (`slots.workspaceMenuItems`: Refresh files, Layout).
 */

export type WorkspaceMenuPlace = "footer" | "bar";

/** Where the menu opens: upward from the wide button, to the right of the square alone. */
export function workspaceMenuPosition(place: WorkspaceMenuPlace) {
  return place === "footer" ? ({ side: "top", align: "start", sideOffset: 6 } as const) : ({ side: "right", align: "end", sideOffset: 8 } as const);
}

/** The menu's button: the square, plus the name and ⌄ in the footer. */
export function WorkspaceMenuTrigger({ place, workspace, label }: { place: WorkspaceMenuPlace; workspace: WorkspaceSummary; label: string }) {
  if (place === "footer") {
    return (
      <DropdownMenuTrigger
        aria-label={label}
        // 6 around the 20px square (top, bottom and left) and 10 after ⌄; the footer row keeps it 8 from
        // the window's left edge and its own top and bottom, as the side panel's rows are inset.
        className="flex h-8 min-w-0 items-center gap-2 rounded-lg pr-2.5 pl-1.5 text-sm font-medium text-sidebar-foreground transition-colors outline-none hover:bg-sidebar-accent focus-visible:bg-sidebar-accent aria-expanded:bg-sidebar-accent"
      >
        <WorkspaceAvatar name={workspace.name} logo={workspace.logo} color={workspace.color} size={20} />
        <span className="min-w-0 truncate">{workspace.name}</span>
        <HugeiconsIcon icon={ArrowDown01Icon} strokeWidth={1.75} aria-hidden className="size-3.5 shrink-0 text-muted-foreground" />
      </DropdownMenuTrigger>
    );
  }
  return (
    <Tooltip>
      <TooltipTrigger
        render={
          <DropdownMenuTrigger
            aria-label={label}
            // 6 around the 24px square on every side.
            className="flex size-9 items-center justify-center rounded-lg transition-colors outline-none hover:bg-sidebar-accent focus-visible:bg-sidebar-accent aria-expanded:bg-sidebar-accent"
          />
        }
      >
        <WorkspaceAvatar name={workspace.name} logo={workspace.logo} color={workspace.color} size={24} />
      </TooltipTrigger>
      <TooltipContent side="right">{workspace.name}</TooltipContent>
    </Tooltip>
  );
}

/** The workspace's own items a feature adds to the menu (`slots.workspaceMenuItems`), after a separator; nothing without one. */
export function WorkspaceMenuItems() {
  const Items = useContext(ShellSlotsContext)?.workspaceMenuItems;
  if (!Items) return null;
  return (
    <>
      <DropdownMenuSeparator />
      <Items />
    </>
  );
}
