import type { ReactNode } from "react";
import { HugeiconsIcon, UnfoldLessIcon, UnfoldMoreIcon } from "@otterflo/ui/lib/icons";
import { cn } from "@otterflo/ui/lib/utils";

/** A quiet line in place of what a change didn't touch. A press shows it under the line. */
export function FoldLine({ isOpen, onTurn, className, children }: { isOpen: boolean; onTurn: () => void; className?: string; children: ReactNode }) {
  return (
    <button
      type="button"
      aria-expanded={isOpen}
      onClick={onTurn}
      className={cn(
        "flex h-[30px] w-full cursor-default items-center gap-2 rounded-lg bg-muted px-2 text-left text-sm text-muted-foreground outline-none select-none",
        "hover:bg-accent hover:text-foreground focus-visible:bg-accent focus-visible:text-foreground",
        className,
      )}
    >
      <HugeiconsIcon icon={isOpen ? UnfoldLessIcon : UnfoldMoreIcon} size={14} strokeWidth={1.75} aria-hidden className="shrink-0" />
      <span dir="auto" className="min-w-0 truncate">
        {children}
      </span>
    </button>
  );
}
