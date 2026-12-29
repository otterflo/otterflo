import { useRef, type ComponentType, type ReactNode } from "react";
import { cn } from "@otterflo/ui/lib/utils";
import { DesktopAccountMenu } from "@/features/desktop/account-menu";
import { isDesktop } from "@/features/desktop/bridge";
import { AgentsAtWork } from "@/features/runs/running-popover";
import { AccountMenu } from "./account-menu";
import { FrameParts } from "./frame-parts";
import { HelpMenu } from "./help-menu";
import { useKeepFocus } from "./keep-focus";
import { RowPlaceContext, type RowPlace } from "./row-place";

/**
 * The workspace row: 40 and the line above it, under the left menu and the side panel. It takes the
 * width those two have (`w-0 min-w-full`), so a long name is cut and never makes them wider. Its
 * whole left part opens the workspace menu; at its right stand its signs (`RowSigns`).
 *
 * With the side panel hidden, or in a section without one, only the menu's 70px are left. The
 * workspace's square stays here, in the middle, and the signs stack above it, at the foot of the
 * left menu's column.
 *
 * It isn't a drag region in the Otterflo app.
 */
export function WorkspaceRow({ place, children }: { place: RowPlace; children?: ReactNode }) {
  return (
    <div className={cn("flex h-[41px] shrink-0 items-center border-t border-border bg-sidebar", place === "row" ? "w-0 min-w-full gap-0.5 px-2" : "w-[70px] justify-center border-r")}>
      {/* The square always shows, however much stands beside it. */}
      <div className={cn("flex min-w-8", place === "row" && "flex-1")}>{isDesktop() ? <DesktopAccountMenu place={place} /> : <AccountMenu place={place} />}</div>
      {children}
    </div>
  );
}

/**
 * The row's quiet places: the statuses that have something to say, the agents at work while there
 * are any, and help, which is always there. Drawn once, in the row or in the column: the agents'
 * button also listens to the runs. It is built anew where it goes, so nothing in it may hold what
 * a person is writing; the keyboard goes along.
 */
export function RowSigns({ place, statuses }: { place: RowPlace; statuses: readonly ComponentType[] }) {
  const around = useRef<HTMLDivElement>(null);
  useKeepFocus("the row's signs", around);
  return (
    <div ref={around} className={place === "row" ? "flex shrink-0 items-center gap-0.5" : "contents"}>
      <RowPlaceContext value={place}>
        <FrameParts parts={statuses} />
      </RowPlaceContext>
      <AgentsAtWork place={place} />
      <HelpMenu place={place} />
    </div>
  );
}
