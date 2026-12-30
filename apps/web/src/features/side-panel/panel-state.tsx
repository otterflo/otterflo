import type { ReactNode } from "react";
import { SidebarMenuSkeleton } from "@otterflo/ui/components/sidebar";
import { Skeleton } from "@otterflo/ui/components/skeleton";
import { cn } from "@otterflo/ui/lib/utils";

/*
 * What a section of a side panel shows in place of its rows: while they load, when they didn't, and
 * when there are none.
 */

const WIDTHS = ["72%", "54%", "64%", "46%", "68%", "58%"];

/**
 * As high as the rows that come, so that nothing under them moves. `tall` is for rows with two lines,
 * `faces` for those that begin with one, and `boxed` for those in a team folder's box, which gives the
 * room around them.
 */
export function PanelLoading({ rows, tall = false, faces = false, boxed = false, label = "Loading" }: { rows: number; tall?: boolean; faces?: boolean; boxed?: boolean; label?: string }) {
  return (
    <div role="status" aria-label={label} className={cn("flex flex-col", !boxed && "px-2")}>
      {Array.from({ length: rows }, (_, index) => (
        <div key={index} className={cn("flex flex-col justify-center gap-2.5 pr-2", boxed ? "pl-[25px]" : tall && !faces ? "pl-1.5" : "pl-7", tall ? "h-12" : "h-7 pointer-coarse:h-11")}>
          <Skeleton className="h-2" style={{ width: WIDTHS[index % WIDTHS.length] }} />
          {tall ? <Skeleton className="h-1.5" style={{ width: WIDTHS[(index + 1) % WIDTHS.length], opacity: 0.6 }} /> : null}
        </div>
      ))}
    </div>
  );
}

/** Team folders on their way: boxes without a color of their own, as high as the closed ones that come. */
export function TeamBoxesLoading({ label = "Loading team folders" }: { label?: string }) {
  return (
    <div role="status" aria-label={label} className="flex flex-col gap-1">
      {Array.from({ length: 5 }, (_, index) => (
        <div key={index} className="rounded-xl bg-sidebar-accent/60 p-[3px]">
          <SidebarMenuSkeleton showIcon />
        </div>
      ))}
    </div>
  );
}

/** "Can't load your chats. Try again". */
export function PanelError({ what, onRetry, boxed }: { what: string; onRetry: () => void; boxed?: boolean }) {
  return (
    <PanelNote boxed={boxed}>
      Can't load {what}.{" "}
      <button type="button" onClick={onRetry} className="rounded-xs text-link outline-none hover:underline focus-visible:underline pointer-coarse:py-3">
        Try again
      </button>
    </PanelNote>
  );
}

/** A quiet sentence where rows would be, its words under the section's name, and in a box under the names of the rows. */
export function PanelNote({ children, boxed = false, className }: { children: ReactNode; boxed?: boolean; className?: string }) {
  return <p className={cn("py-1 pr-2 text-xs text-pretty text-muted-foreground", boxed ? "pl-[25px]" : "pl-3.5", className)}>{children}</p>;
}
