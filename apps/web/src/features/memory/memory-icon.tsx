import { ColorIcon } from "@otterflo/ui/components/color-icon";
import { ROLE_DRAWINGS } from "@/features/icons/drawings";

/**
 * Memory's mark (contracts/memory.md, "UI contract": "no icon beyond the Guide's memory mark"), on
 * a MEMORY.md in the tree, on the Guide itself, and on the chat lines.
 */
export function MemoryIcon({ className }: { className?: string }) {
  return <ColorIcon name={ROLE_DRAWINGS.memory} className={className} />;
}
