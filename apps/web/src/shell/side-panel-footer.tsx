import type { ComponentType } from "react";
import { cn } from "@otterflo/ui/lib/utils";
import { DesktopAccountMenu } from "@/features/desktop/account-menu";
import { isDesktop } from "@/features/desktop/bridge";
import { AccountMenu } from "./account-menu";
import { HelpMenu } from "./help-menu";

/**
 * The shell's footer (2026-12-08, in place of the status bar): one 40 row (and its hairline), as
 * tall as the top row, across the bottom of
 * the activity bar and the side panel, under one hairline, as wide as they are (it follows the
 * side panel's width as it's dragged).
 *
 * - With the side panel shown: the workspace menu's 32 px button at the left, 8 in from the window's
 *   edge and centered on the row, the name and ⌄ running on into the side panel; then the
 *   statuses that have something to say (sync while it isn't all synced, the app's conflicts and
 *   Claude Code's changes, who's here) and help at the side panel's right edge.
 * - With it hidden (or an activity without one): only the 60 px column with the workspace's
 *   square; the statuses and help stack above it in the activity bar.
 *
 * It isn't a drag region in the Otterflo app.
 */
export function ShellFooter({ expanded, statusItems }: { expanded: boolean; statusItems: readonly ComponentType[] }) {
  const place = expanded ? "footer" : "bar";
  return (
    <div className={cn("flex h-[41px] shrink-0 items-center border-t border-border bg-sidebar", expanded ? "gap-0.5 px-2" : "w-[60px] justify-center border-r")}>
      <div className={cn("flex min-w-0", expanded && "flex-1")}>{isDesktop() ? <DesktopAccountMenu place={place} /> : <AccountMenu place={place} />}</div>
      {expanded ? (
        <>
          <div className="flex shrink-0 items-center gap-0.5">
            {statusItems.map((Item, index) => (
              <Item key={index} />
            ))}
          </div>
          <HelpMenu place="footer" />
        </>
      ) : null}
    </div>
  );
}
