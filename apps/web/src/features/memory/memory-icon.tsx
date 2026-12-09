import { Bookmark01Icon, HugeiconsIcon } from "@otterflo/ui/lib/icons";
import { cn } from "@otterflo/ui/lib/utils";

/**
 * Memory's mark (contracts/memory.md, "UI contract": "no icon beyond the Guide's memory mark"):
 * the bookmark, on a MEMORY.md in the tree, the Guide's "What Otterflo remembers", Recently
 * remembered and the chat lines. It takes the color around it.
 */
export function MemoryIcon({ className, strokeWidth = 1.5 }: { className?: string; strokeWidth?: number }) {
  return <HugeiconsIcon icon={Bookmark01Icon} strokeWidth={strokeWidth} aria-hidden data-memory-icon="" className={cn("size-4 shrink-0", className)} />;
}
