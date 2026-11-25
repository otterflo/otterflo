import { useMemo } from "react";
import type { DesignApi } from "../extensions";
import type { ParsedNode } from "@otterflo/design";
import { DatabaseIcon, HugeiconsIcon } from "@otterflo/ui/lib/icons";
import { cn } from "@otterflo/ui/lib/utils";

/*
 * Small pieces live data shares (W108): the source's tile, the masked icon, and finding the
 * selected layer.
 */

/** A source's kind as a tile: Postgres is its blue with a white cylinder. */
export function SourceTile({ kind, className }: { kind: string; className?: string }) {
  return (
    <span
      aria-hidden
      className={cn("flex size-4 shrink-0 items-center justify-center rounded-[4px] text-white", kind === "postgres" ? "bg-[#336791]" : "bg-muted-foreground", className)}
    >
      <HugeiconsIcon icon={DatabaseIcon} strokeWidth={2.25} className="size-2.5" />
    </span>
  );
}

/** "Postgres". */
export function sourceKindLabel(kind: string): string {
  return kind === "postgres" ? "Postgres" : kind.charAt(0).toUpperCase() + kind.slice(1);
}

/** A rounded square with three dots: values shown masked. */
export function MaskedIcon({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 24 24" fill="none" aria-hidden className={cn("size-3.5 shrink-0", className)}>
      <path
        d="M3 12C3 7.76 3 5.64 4.32 4.32C5.64 3 7.76 3 12 3C16.24 3 18.36 3 19.68 4.32C21 5.64 21 7.76 21 12C21 16.24 21 18.36 19.68 19.68C18.36 21 16.24 21 12 21C7.76 21 5.64 21 4.32 19.68C3 18.36 3 16.24 3 12Z"
        stroke="currentColor"
        strokeWidth={1.5}
      />
      <path d="M8 12H8.01M12 12H12.01M16 12H16.01" stroke="currentColor" strokeWidth={2.5} strokeLinecap="round" />
    </svg>
  );
}

export function findNode(node: ParsedNode, oid: string): ParsedNode | null {
  if (node.oid === oid) return node;
  for (const child of node.children) {
    if (child.type !== "element") continue;
    const found = findNode(child, oid);
    if (found) return found;
  }
  return null;
}

/** The one selected layer (never an artboard's root), or null. */
export function useSelectedLayer(api: DesignApi): { artboard: string; node: ParsedNode } | null {
  const { artboard: artboardId, oids } = api.selection;
  const artboard = artboardId ? api.design.artboards.find((item) => item.id === artboardId) : undefined;
  const oid = oids.length === 1 ? oids[0]! : null;
  return useMemo(() => {
    if (!artboard || !oid || oid === artboard.tree.root.oid) return null;
    const node = findNode(artboard.tree.root, oid);
    return node ? { artboard: artboard.id, node } : null;
  }, [artboard, oid]);
}

/** The one selected layer, for `applies`: plain, so it can run outside React. */
export function selectedLayerOid(api: DesignApi): string | null {
  const { artboard: artboardId, oids } = api.selection;
  if (!artboardId || oids.length !== 1) return null;
  const artboard = api.design.artboards.find((item) => item.id === artboardId);
  if (!artboard || oids[0] === artboard.tree.root.oid) return null;
  return oids[0]!;
}
