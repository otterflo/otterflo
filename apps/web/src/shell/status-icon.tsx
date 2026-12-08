import type { ReactNode } from "react";
import { Button } from "@otterflo/ui/components/button";
import { Tooltip, TooltipContent, TooltipTrigger } from "@otterflo/ui/components/tooltip";
import { HugeiconsIcon, type IconSvgElement } from "@otterflo/ui/lib/icons";
import { cn } from "@otterflo/ui/lib/utils";

/** A status as a small icon button: its words in the tooltip (and its name), its action on click. */
export function StatusIcon({
  icon,
  label,
  tone = "default",
  spin = false,
  onClick,
  children,
}: {
  icon?: IconSvgElement;
  label: string;
  tone?: "default" | "destructive" | "warning";
  spin?: boolean;
  onClick?: () => void;
  /** Drawn in place of the icon (a mark, faces). */
  children?: ReactNode;
}) {
  return (
    <Tooltip>
      <TooltipTrigger
        render={
          <Button
            variant="ghost"
            size="icon-sm"
            aria-label={label}
            onClick={onClick}
            className={cn(
              "w-auto min-w-6 px-1",
              tone === "default" && "text-muted-foreground hover:text-foreground",
              tone === "destructive" && "text-destructive hover:text-destructive",
              tone === "warning" && "text-warning hover:text-warning",
            )}
          />
        }
      >
        {children ?? (icon ? <HugeiconsIcon icon={icon} strokeWidth={1.75} aria-hidden className={cn("size-4", spin && "animate-spin [animation-duration:2s]")} /> : null)}
      </TooltipTrigger>
      <TooltipContent side="top">{label}</TooltipContent>
    </Tooltip>
  );
}
