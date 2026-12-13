import { designDisplayName } from "@otterflo/design";
import { Skeleton } from "@otterflo/ui/components/skeleton";
import { useActiveWorkspace } from "@/lib/api/use-workspace";
import { useTreeState, useWorkspaceStorage } from "@/lib/storage/workspace-storage";
import type { TreeNode } from "@/lib/tree/tree-state";
import { DesignPreview } from "../preview/design-preview";
import { useDesignKind, type DesignKindRef } from "./design-kind";
import { KindMark } from "./kind-icon";
import { DesignPicture, type PictureSource } from "./preview-picture";
import { isKindId, kindBasics } from "./registry";

/*
 * A design in Search's preview pane, whatever its kind: a design of artboards by its preview
 * (../preview/design-preview.tsx); a CAD model or a circuit board by its preview.png on the plate
 * (its mark while it loads or has none), its name and what it is. Nothing runs here.
 */
export function AnyDesignPreview({ node, embedded = false }: { node: TreeNode; embedded?: boolean }) {
  const kind = useDesignKind(node.id);
  const { workspace } = useActiveWorkspace();
  const session = useWorkspaceStorage();
  const state = useTreeState();
  if (!kind) return <Skeleton className="aspect-[16/10] w-full rounded-xl" />;
  if (kind.id === "ui") return <DesignPreview node={node} embedded={embedded} />;
  return <KindDesignPreview node={node} kind={kind} source={{ storage: session?.storage ?? null, workspaceId: workspace.id, state }} />;
}

/** A CAD model, a circuit board or a kind this build doesn't know: its picture, name and kind. */
export function KindDesignPreview({ node, kind, source }: { node: Pick<TreeNode, "id" | "name">; kind: Exclude<DesignKindRef, { id: "ui" }>; source: PictureSource }) {
  const label = isKindId(kind.id) ? kindBasics(kind.id).label : "A design this version of Otterflo doesn't know";
  const mark = <KindMark kind={kind} strokeWidth={1.25} className="size-10" />;
  return (
    <div className="flex w-full max-w-[880px] flex-col gap-3.5">
      <div className="flex aspect-[16/10] items-center justify-center overflow-hidden rounded-xl border border-border bg-sidebar">
        <DesignPicture source={source} designId={node.id} fallback={mark} />
      </div>
      <div className="flex min-w-0 flex-col gap-1">
        <h2 className="truncate text-sm font-semibold text-foreground">{designDisplayName(node.name)}</h2>
        <span className="text-xs text-muted-foreground">{label}</span>
      </div>
    </div>
  );
}
