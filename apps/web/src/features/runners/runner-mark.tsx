import { CloudIcon, ComputerIcon, HugeiconsIcon } from "@otterflo/ui/lib/icons";
import { cn } from "@otterflo/ui/lib/utils";
import { AnyIcon } from "@/features/icons/any-icon";
import type { RunnerPresence } from "./types";

/*
 * A runner's mark: a computer in a gray tile, with a dot for its state, green online
 * and gray offline. One that never connected is a thin computer in a dashed outline, with no dot.
 */

const TILE = { sm: "size-[18px] rounded-[5px]", md: "size-7 rounded-md", lg: "size-14 rounded-xl" } as const;
const DRAWING = { sm: "size-4", md: "size-4", lg: "size-7" } as const;

/** The status dot alone: green online, gray offline. */
export function PresenceDot({ presence, className }: { presence: RunnerPresence; className?: string }) {
  if (presence === "never") return null;
  return (
    <span
      aria-hidden
      className={cn("size-1.5 shrink-0 rounded-full", presence === "online" ? "bg-success" : "bg-line-number", className)}
    />
  );
}

/** 56 on its own page, 28 on the list, 18 in pickers, with the state's dot on its corner. */
export function RunnerMark({
  presence,
  size = "sm",
  className,
}: {
  presence: RunnerPresence;
  size?: "sm" | "md" | "lg";
  className?: string;
}) {
  return (
    <span
      aria-hidden
      className={cn(
        "relative flex shrink-0 items-center justify-center text-foreground",
        TILE[size],
        presence === "never" ? "border border-dashed border-border-focus text-muted-foreground" : size === "sm" ? "" : "bg-muted",
        className,
      )}
    >
      <AnyIcon icon={presence === "never" ? ComputerIcon : "computer"} className={DRAWING[size]} />
      {presence !== "never" ? (
        <span
          className={cn(
            "absolute rounded-full ring-2 ring-background",
            size === "lg" ? "right-0 bottom-0 size-3" : "-right-0.5 -bottom-0.5 size-[7px]",
            presence === "online" ? "bg-success" : "bg-line-number",
          )}
        />
      ) : null}
    </span>
  );
}

/** Otterflo cloud, in the same place a runner's mark goes. */
export function CloudMark({ className }: { className?: string }) {
  return (
    <span aria-hidden className={cn("flex size-[18px] shrink-0 items-center justify-center text-foreground", className)}>
      <HugeiconsIcon icon={CloudIcon} strokeWidth={1.5} className="size-4" />
    </span>
  );
}
