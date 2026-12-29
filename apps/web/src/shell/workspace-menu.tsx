import { useContext, type ReactNode } from "react";
import { DropdownMenuContent, DropdownMenuSeparator, DropdownMenuTrigger } from "@otterflo/ui/components/dropdown-menu";
import { Tooltip, TooltipContent, TooltipTrigger } from "@otterflo/ui/components/tooltip";
import { CUT, showCutText } from "@otterflo/ui/lib/cut-text";
import { cn } from "@otterflo/ui/lib/utils";
import type { WorkspaceSummary } from "@/lib/api/types";
import { MoreDetailItem, useMoreDetail } from "./more-detail";
import { LONG_TOOLTIP, rowMenuPosition, type RowPlace } from "./row-place";
import { ShellSlotsContext } from "./slots";
import { WorkspaceAvatar } from "./workspace-avatar";

/*
 * What the browser's workspace menu (./account-menu.tsx) and the Otterflo app's
 * (features/desktop/account-menu.tsx) have in common: what they open from, their frame with "More
 * detail" at its top, and the items the workspace itself adds.
 */

const triggerClass = "flex h-8 items-center rounded-lg transition-colors outline-none hover:bg-sidebar-accent focus-visible:bg-sidebar-accent aria-expanded:bg-sidebar-accent";

/**
 * In the workspace row (./workspace-row.tsx): the workspace's square and its name over all of the row's left part, or the square
 * alone while the side panel is hidden. One button in both places, so it keeps the keyboard, and an open menu, when the panel
 * hides or shows.
 */
export function WorkspaceMenuTrigger({ place, workspace, label }: { place: RowPlace; workspace: WorkspaceSummary; label: string }) {
  const row = place === "row";
  return (
    <Tooltip disabled={row}>
      <TooltipTrigger
        render={
          <DropdownMenuTrigger
            aria-label={label}
            onPointerEnter={showCutText}
            // 6 around the 20px square, and the row keeps the button 8 from the window's edge: the square starts 14 in.
            className={cn(triggerClass, row ? "w-full min-w-0 gap-2 px-1.5 text-sm font-medium text-sidebar-foreground" : "w-8 justify-center")}
          />
        }
      >
        <WorkspaceAvatar name={workspace.name} logo={workspace.logo} color={workspace.color} size={20} />
        {row ? (
          <span {...CUT} className="min-w-0 truncate">
            {workspace.name}
          </span>
        ) : null}
      </TooltipTrigger>
      <TooltipContent side="right" dir="auto" className={LONG_TOOLTIP}>
        {workspace.name}
      </TooltipContent>
    </Tooltip>
  );
}

/** Its rows start 10 in, like "More detail", and every line in it is quiet, with 6 over and under it. */
const FRAME =
  "flex flex-col rounded-[14px] p-2 [&>*]:shrink-0 [&_[role^=menuitem]]:px-2.5 [&_[data-slot=dropdown-menu-label]]:px-2.5 [&_[role=separator]]:mx-0 [&_[role=separator]]:my-1.5 [&_[role=separator]]:bg-line-subtle";

/** The menu itself, 272 wide and 10 from the window's edge. `children` is everything under "More detail". */
export function WorkspaceMenuContent({ place, className, children }: { place: RowPlace; className?: string; children: ReactNode }) {
  const moreDetail = useMoreDetail();
  return (
    <DropdownMenuContent {...rowMenuPosition(place, "start")} alignOffset={place === "row" ? 2 : 0} className={cn("w-[272px]", FRAME, className)}>
      <MoreDetailItem {...moreDetail} />
      <DropdownMenuSeparator />
      {children}
    </DropdownMenuContent>
  );
}

/**
 * The workspaces in it, `rows` of them with their headings. With more than fit in the window they
 * scroll by themselves, so what is over and under them stays in reach: a long list gives way until
 * three rows and a half are left. A short one is as high as its rows.
 */
export function WorkspaceMenuList({ rows, children }: { rows: number; children: ReactNode }) {
  return <div className={cn("overflow-y-auto", rows > 3 && "min-h-[105px] shrink!")}>{children}</div>;
}

/** The workspace's own items a feature adds to the menu (`slots.workspaceMenuItems`, with their own separator): Layout, while a file is open. Nothing without one. */
export function WorkspaceMenuItems() {
  const Items = useContext(ShellSlotsContext)?.workspaceMenuItems;
  return Items ? <Items /> : null;
}
