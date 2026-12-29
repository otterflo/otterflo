import { ColorIcon } from "@otterflo/ui/components/color-icon";
import { DesignIcon } from "@/features/files/file-icon";
import { ROLE_DRAWINGS } from "@/features/icons/drawings";
import { useDesignKind, type DesignKindRef } from "./design-kind";
import { isKindId } from "./registry";

/*
 * A design's icon by its kind (contracts/design.md, "Kinds"): a CAD model and a circuit board have
 * their own, and an HTML design has Design's (as does any design while its design.json is read), in
 * the tree, tabs, the bar and Design's lists alike.
 */

export function KindMark({ kind, className }: { kind: DesignKindRef | null; className?: string }) {
  if (kind && isKindId(kind.id)) return <ColorIcon name={ROLE_DRAWINGS[kind.id]} className={className} />;
  return <DesignIcon className={className} />;
}

/** The icon of the design `nodeId`, by what its design.json says. */
export function DesignNodeIcon({ nodeId, className }: { nodeId: string; className?: string }) {
  return <KindMark kind={useDesignKind(nodeId)} className={className} />;
}
