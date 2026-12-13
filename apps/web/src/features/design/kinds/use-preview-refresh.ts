import { useEffect, useMemo, useRef } from "react";
import { useTreeState } from "@/lib/storage/workspace-storage";
import type { TreeNode } from "@/lib/tree/tree-state";
import type { KindFilesState } from "./kind-files";
import { drawPreview, PREVIEW_FILE, PreviewRefresher, previewStateOf, type PreviewRefreshDeps, type PreviewState } from "./preview-refresh";
import type { DesignKind, KindDesign, KindRunner } from "./registry";

/*
 * KindView keeps preview.png current (./preview-refresh.ts): one refresher per open design, fed
 * the design as it is on every change. Nothing here is shown: a picture that can't be drawn or
 * saved leaves one line in the console.
 */

/** Drives a refresher with `state` (null: none, as for a kind this build doesn't have). The deps are read when used. */
export function usePreviewRefresher(state: PreviewState | null, deps: PreviewRefreshDeps): void {
  const latest = useRef(deps);
  latest.current = deps;
  const refresher = useRef<PreviewRefresher | null>(null);
  const enabled = state !== null;
  useEffect(() => {
    if (!enabled) return;
    const made = new PreviewRefresher({
      draw: (files) => latest.current.draw(files),
      save: (png) => latest.current.save(png),
      canWrite: () => latest.current.canWrite(),
      log: (error) => latest.current.log(error),
    });
    refresher.current = made;
    return () => {
      made.dispose();
      if (refresher.current === made) refresher.current = null;
    };
  }, [enabled]);
  useEffect(() => {
    if (state) refresher.current?.update(state);
  }, [state]);
}

/** The refresh for an open CAD model or circuit board: a kind this build has, drawn in the design's sandbox. */
export function useKindPreviewRefresh({
  node,
  kind,
  design,
  files,
  runner,
  canEdit,
  savePreview,
}: {
  node: TreeNode;
  kind: DesignKind | null;
  design: KindDesign;
  files: Pick<KindFilesState, "loaded" | "saveState">;
  runner: KindRunner;
  canEdit: boolean;
  savePreview(png: Uint8Array): Promise<number>;
}): void {
  const tree = useTreeState();
  const state = useMemo(
    () =>
      kind
        ? previewStateOf({ tree, designId: node.id, files: design.files, sourceFiles: kind.sourceFiles, canEdit, loaded: files.loaded, saveState: files.saveState })
        : null,
    [kind, tree, node.id, design.files, canEdit, files.loaded, files.saveState],
  );
  usePreviewRefresher(state, {
    draw: (texts) => drawPreview(runner, texts),
    save: savePreview,
    canWrite: () => canEdit,
    log: (error) => console.warn(`Otterflo couldn't refresh ${PREVIEW_FILE} for “${design.path}”:`, error instanceof Error ? error.message : error),
  });
}
