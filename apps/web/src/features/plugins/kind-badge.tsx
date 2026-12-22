import { Badge } from "@otterflo/ui/components/badge";
import { CheckmarkBadge01Icon, HugeiconsIcon } from "@otterflo/ui/lib/icons";
import { cn } from "@otterflo/ui/lib/utils";

/*
 * Verified or Custom (the founder, 2026-12-19; contracts/skills-catalog.md): Verified plugins and
 * skills are the ones Otterflo adds and checks, listed in its catalog; Custom ones are what a
 * workspace adds itself (a custom plugin or MCP server, a skill imported, written here, or a
 * verified skill someone edited). The side panel doesn't show them.
 */
export type CatalogKind = "verified" | "custom";

/** `compact`: the check alone, for tight rows (the Plugins page's app cards and tiles), still read as "Verified". */
export function KindBadge({ kind, compact = false, className }: { kind: CatalogKind; compact?: boolean; className?: string }) {
  if (kind === "verified" && compact) {
    return (
      <span role="img" aria-label="Verified" title="Verified: added and checked by Otterflo" data-kind="verified" className={cn("inline-flex shrink-0 text-primary", className)}>
        <HugeiconsIcon icon={CheckmarkBadge01Icon} strokeWidth={2} aria-hidden className="size-3.5" />
      </span>
    );
  }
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
