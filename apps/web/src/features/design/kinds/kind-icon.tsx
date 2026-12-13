import { HugeiconsIcon } from "@otterflo/ui/lib/icons";
import { cn } from "@otterflo/ui/lib/utils";
import { DesignIcon } from "@/features/files/file-icon";
import { useDesignKind, type DesignKindRef } from "./design-kind";
import { isKindId, kindBasics } from "./registry";

/*
 * A design's mark by its kind (contracts/design.md, "Kinds"): the pen nib for HTML designs (and
 * while design.json is read), the kind's own icon for a CAD model or a circuit board, in the
 * design color, as the tree, tabs, the bar and Design's lists show it.
 */

export function KindMark({ kind, className, strokeWidth = 1.5 }: { kind: DesignKindRef | null; className?: string; strokeWidth?: number }) {
  if (kind && isKindId(kind.id)) {
    return <HugeiconsIcon icon={kindBasics(kind.id).icon} strokeWidth={strokeWidth} aria-hidden data-design-icon="" className={cn("size-4 text-file-design", className)} />;
  }
  return <DesignIcon strokeWidth={strokeWidth} className={className} />;
}

/** The mark of the design `nodeId`, by what its design.json says. */
export function DesignNodeIcon({ nodeId, className, strokeWidth }: { nodeId: string; className?: string; strokeWidth?: number }) {
  return <KindMark kind={useDesignKind(nodeId)} className={className} strokeWidth={strokeWidth} />;
}
