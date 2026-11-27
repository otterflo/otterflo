import { CloudIcon, ComputerIcon, HugeiconsIcon, LaptopIcon, ServerStack01Icon, type IconSvgElement } from "@otterflo/ui/lib/icons";
import { cn } from "@otterflo/ui/lib/utils";
import type { RunnerPresence } from "./types";

/*
 * A runner's mark (W99, W102): a machine in a gray tile, with a dot for its state, green online
 * and gray offline. One that never connected is a dashed outline with no dot. The API doesn't
 * say what kind of machine it is, so a name that says Mac or laptop gets the laptop.
 */

const LAPTOP_NAME = /\b(mac|macbook|imac|laptop|notebook)\b|'s mac\b|’s mac\b/i;

export function runnerIcon(name: string, presence: RunnerPresence | null): IconSvgElement {
  if (presence === "never") return ComputerIcon;
  return LAPTOP_NAME.test(name) ? LaptopIcon : ServerStack01Icon;
}

/** The status dot alone: green online, gray offline. */
export function PresenceDot({ presence, className }: { presence: RunnerPresence; className?: string }) {
  if (presence === "never") return null;
  return (
    <span
      aria-hidden
      className={cn("size-1.5 shrink-0 rounded-full", presence === "online" ? "bg-success" : "bg-muted-foreground/60", className)}
    />
  );
}

/** A 36 tile on the list (W99), 18 in pickers (W102), with the state's dot on its corner. */
export function RunnerMark({
  name,
  presence,
  size = "sm",
  className,
}: {
  name: string;
  presence: RunnerPresence;
  size?: "sm" | "lg";
  className?: string;
}) {
  const large = size === "lg";
  return (
    <span
      aria-hidden
      className={cn(
        "relative flex shrink-0 items-center justify-center text-foreground",
        large ? "size-9 rounded-lg" : "size-[18px] rounded-[5px]",
        presence === "never" ? "border border-dashed border-border-focus/70 text-muted-foreground" : large ? "bg-muted" : "",
        className,
      )}
    >
      <HugeiconsIcon icon={runnerIcon(name, presence)} strokeWidth={1.5} className={large ? "size-[18px]" : "size-4"} />
      {presence !== "never" ? (
        <span
          className={cn(
            "absolute rounded-full ring-2 ring-background",
            large ? "-right-0.5 -bottom-0.5 size-2" : "-right-0.5 -bottom-0.5 size-[7px]",
            presence === "online" ? "bg-success" : "bg-muted-foreground/60",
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
