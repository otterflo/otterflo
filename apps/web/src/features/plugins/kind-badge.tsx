import { Badge } from "@otterflo/ui/components/badge";
import { CheckmarkBadge01Icon, HugeiconsIcon } from "@otterflo/ui/lib/icons";

/*
 * Verified or Custom (the founder, 2026-12-19; contracts/skills-catalog.md): Verified plugins and
 * skills are the ones Otterflo adds and checks, listed in its catalog; Custom ones are what a
 * workspace adds itself (a custom plugin or MCP server, a skill imported, written here, or a
 * verified skill someone edited). The side panel doesn't show them.
 */
export type CatalogKind = "verified" | "custom";

export function KindBadge({ kind, className }: { kind: CatalogKind; className?: string }) {
  if (kind === "verified") {
    return (
      <Badge variant="tint" className={className} title="Added and checked by Otterflo">
        <HugeiconsIcon icon={CheckmarkBadge01Icon} strokeWidth={2} aria-hidden />
        Verified
      </Badge>
    );
  }
  return (
    <Badge variant="secondary" className={className} title="Added by your workspace">
      Custom
    </Badge>
  );
}
