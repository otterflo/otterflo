import { HugeiconsIcon, Plug01Icon } from "@otterflo/ui/lib/icons";
import { cn } from "@otterflo/ui/lib/utils";

/**
 * A custom plugin's mark (P22): a plug on a dark tile, the same for every server a workspace adds,
 * since a server brings no artwork Otterflo has checked. The side panel's strips, the Plugins page
 * and the server's page draw it.
 */
export function CustomServerTile({ size = 28, className }: { size?: number; className?: string }) {
  return (
    <span
      aria-hidden
      data-glyph="custom"
      className={cn("flex shrink-0 items-center justify-center rounded-[22%] bg-foreground text-background", className)}
      style={{ width: size, height: size }}
    >
      <HugeiconsIcon icon={Plug01Icon} strokeWidth={size >= 28 ? 1.75 : 2} style={{ width: Math.round(size * 0.55), height: Math.round(size * 0.55) }} />
    </span>
  );
}
