import { useQuery } from "@tanstack/react-query";
import type { ReactNode } from "react";
import { designDisplayName } from "@otterflo/design";
import type { StorageClient } from "@/lib/storage/client";
import { childrenOf, type TreeNode, type TreeState } from "@/lib/tree/tree-state";
import { currentPath } from "@/features/files/display-name";
import { fileTextQuery } from "@/features/files/content";
import { kindRefOf, manifestNodeOf, type DesignKindRef } from "@/features/design/kinds/design-kind";
import { KindMark } from "@/features/design/kinds/kind-icon";
import { previewNodeOf } from "@/features/design/kinds/preview-refresh";
import { isKindId, kindBasics } from "@/features/design/kinds/registry";
import { designFiles } from "@/features/design/model/design-files";
import { useItems, useOpening, useTree } from "../../item-resolve";
import { DesignImage, useRecordStorage } from "../pictures";
import { changedLabel, parentLabel } from "../record-facts";
import { RecordPanel } from "../record-panel";
import { RecordRow, RecordThumb } from "../record-row";

/*
 * A design's row (Paper "Chat · Record cards library", 01 and 02), canvas designs, CAD models and
 * circuit boards alike: its mark by kind, its name, its artboards or its kind, its cover as a
 * thumbnail, and when it was last edited (a CAD model or a board: built, its preview's time). Open:
 * the agent's note, its cover large, Open design. No download: exports run in the design's own
 * page, and a row only goes somewhere.
 */

/** What design.json says the design is: read with the canvas's own query; HTML without one, or without storage. */
function useKindOf(designId: string, tree: TreeState): DesignKindRef {
  const items = useItems();
  const storage = useRecordStorage();
  const manifest = manifestNodeOf(tree, designId);
  const text = useQuery({
    ...fileTextQuery(storage as StorageClient, items.workspaceId, manifest?.id ?? "", manifest?.version ?? null),
    enabled: Boolean(storage && manifest),
    retry: false,
  });
  return text.data ? kindRefOf(text.data.text) : { id: "ui" };
}

/** The newest change inside a design: its own files, and its artboards. */
function lastEdited(design: TreeNode, tree: TreeState): string | null {
  const inside = [...childrenOf(tree, design.id), ...designFiles(tree, design.id).artboards.map((artboard) => artboard.node)];
  return [design, ...inside].map((node) => node.updatedAt).filter((at): at is string => Boolean(at)).sort().pop() ?? null;
}

export function DesignRecord({ node, rowId, note }: { node: TreeNode; rowId: string; note?: ReactNode }) {
  const items = useItems();
  const tree = useTree();
  const opening = useOpening();
  const kind = useKindOf(node.id, tree);
  const go = opening({ kind: "node", node });
  const built = isKindId(kind.id);
  const count = designFiles(tree, node.id).artboards.length;
  const suffix = built ? kindBasics(kind.id as Parameters<typeof kindBasics>[0]).label : count ? `${count} ${count === 1 ? "artboard" : "artboards"}` : null;
  const when = built ? changedLabel("Built", previewNodeOf(tree, node.id)?.updatedAt, items.now) : changedLabel("Edited", lastEdited(node, tree), items.now);
  const name = designDisplayName(node.name);
  const cover = (plate: ReactNode) => <DesignImage designId={node.id} workspaceId={items.workspaceId} tree={tree} fallback={plate} />;
  return (
    <RecordRow
      id={rowId}
      kind="design"
      href={go.href}
      onGo={go.onOpen}
      icon={<KindMark kind={kind} />}
      title={name}
      suffix={suffix}
      lane={<RecordThumb>{cover(null)}</RecordThumb>}
      trailing={when ? { text: when } : null}
      tooltip={[name, suffix, when].filter(Boolean).join(" · ")}
    >
      <RecordPanel note={note} primary={{ label: "Open design", ...go }} meta={parentLabel(currentPath(node, tree))}>
        <div className="flex h-[180px] items-center justify-center overflow-hidden rounded-lg border border-border bg-muted">
          {cover(<KindMark kind={kind} className="size-8 opacity-60" />)}
        </div>
      </RecordPanel>
    </RecordRow>
  );
}
