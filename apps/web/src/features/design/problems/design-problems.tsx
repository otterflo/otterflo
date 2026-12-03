import { useQuery } from "@tanstack/react-query";
import { useNavigate } from "@tanstack/react-router";
import { useMemo } from "react";
import { sanitizeArtboard } from "@otterflo/design";
import { Button } from "@otterflo/ui/components/button";
import { Alert02Icon, File02Icon, HugeiconsIcon } from "@otterflo/ui/lib/icons";
import { useActiveWorkspace } from "@/lib/api/use-workspace";
import { at } from "@/lib/links";
import { useTreeState, useWorkspaceStorage } from "@/lib/storage/workspace-storage";
import { ancestorsOf, getNode, pathOf } from "@/lib/tree/tree-state";
import { fileTextQuery } from "@/features/files/content";
import { filesStore } from "@/features/files/files-store";
import { FixWithAgent } from "@/features/fixes/fix-with-agent";
import type { DesignApi } from "../extensions";
import { artboardProblem, manifestProblem } from "./problems";

/*
 * A design's problems (contracts/design.md, "Fix with agent"): a bar at the bottom of the canvas
 * when design.json won't read, or when the selected artboard fails its checks or its file held
 * parts the cleanup had to take out. There is no instant fix for these, so Fix with agent is the
 * first button, then Open the file.
 */
export function DesignProblemsBar({ api }: { api: DesignApi }) {
  const { workspace } = useActiveWorkspace();
  const session = useWorkspaceStorage();
  const tree = useTreeState();
  const navigate = useNavigate();

  const manifestNode = api.design.manifestNodeId ? getNode(tree, api.design.manifestNodeId) : undefined;
  const manifestText = useQuery({
    ...fileTextQuery(session?.storage as NonNullable<typeof session>["storage"], workspace.id, manifestNode?.id ?? "", manifestNode?.version ?? null),
    enabled: Boolean(session && manifestNode),
  });
  const manifest = manifestProblem(manifestText.data?.text);

  // The selected artboard, or the only one.
  const artboards = api.design.artboards;
  const artboard = artboards.find((each) => each.id === api.selection.artboard) ?? (artboards.length === 1 ? artboards[0] : undefined);
  // As stored, from the cache the canvas filled: what the cleanup took out of it.
  const stored = useQuery({
    ...fileTextQuery(session?.storage as NonNullable<typeof session>["storage"], workspace.id, artboard?.nodeId ?? "", artboard?.version ?? null),
    enabled: Boolean(session && artboard),
  });
  const removed = useMemo(
    () => (artboard && stored.data ? sanitizeArtboard(stored.data.text, { id: artboard.id }).removed.length : 0),
    [artboard, stored.data],
  );
  const boardProblem = artboard ? artboardProblem(artboard.tree, api.design.kit, removed) : null;

  const shown = manifest && manifestNode ? { problem: manifest, nodeId: manifestNode.id } : boardProblem && artboard ? { problem: boardProblem, nodeId: artboard.nodeId } : null;
  const path = shown ? pathOf(tree, shown.nodeId) : null;
  if (!shown || !path || api.tool === "comment") return null;

  const openFile = () => {
    const node = getNode(tree, shown.nodeId);
    filesStore(workspace.id).openFile(shown.nodeId, { reveal: ancestorsOf(tree, shown.nodeId).map((ancestor) => ancestor.id) });
    void navigate(at.file(node ?? { id: shown.nodeId }));
  };

  return (
    <div role="alert" className="flex min-h-8 max-w-[640px] items-center gap-1.5 rounded-lg bg-background py-0.5 pr-1 pl-2 text-xs shadow-floating ring-1 ring-foreground/8">
      <HugeiconsIcon icon={Alert02Icon} strokeWidth={2} aria-hidden className="size-3.5 shrink-0 text-warning" />
      <span className="min-w-0 flex-1 text-foreground">{shown.problem}</span>
      <span aria-hidden className="mx-0.5 h-4 w-px shrink-0 bg-border" />
      <FixWithAgent path={path} problem={shown.problem} canWrite={!api.readOnly} variant="ghost" size="sm" />
      <Button variant="ghost" size="sm" onClick={openFile}>
        <HugeiconsIcon icon={File02Icon} strokeWidth={2} data-icon="inline-start" />
        Open the file
      </Button>
    </div>
  );
}
