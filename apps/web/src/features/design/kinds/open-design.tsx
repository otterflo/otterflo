import type { ReactNode } from "react";
import { Skeleton } from "@otterflo/ui/components/skeleton";
import type { TreeNode } from "@/lib/tree/tree-state";
import { Breadcrumb } from "@/features/files/editor/file-bar";
import { AskAboutFileButton } from "@/features/files/editor/ask-about-file";
import { FileMenu } from "@/features/files/editor/file-menu";
import { DocPresence } from "@/features/live/doc-presence";
import { cn } from "@otterflo/ui/lib/utils";
import { DesignView } from "../design-view";
import { useDesignKind, type DesignKindRef } from "./design-kind";
import { KindViewFrame } from "./kind-view";
import "./load-kinds";
import { designKind } from "./registry";
import { useKindRunner } from "./runner";
import { downloadBytes, useKindDesign } from "./use-kind-design";
import { useKindPreviewRefresh } from "./use-preview-refresh";

/*
 * Where a design opens, whatever its kind (contracts/design.md, "Kinds", "Where a design opens"):
 * in Files beside the tree, in Design full width, and beside a chat. design.json says what it is:
 * HTML artboards open on the canvas (DesignView); a CAD model or a circuit board in KindView;
 * a kind this build doesn't know, in KindView with its Code view and a line saying so.
 */

export interface OpenDesignProps {
  node: TreeNode;
  /** Before the design's place in the bar: the way back (designs/design-page.tsx). */
  leading?: ReactNode;
  /** A folder in the design's place was clicked: show it in Files. */
  onAncestor?: (folder: TreeNode) => void;
  /** In Files: Open in Design, the design full width in Design. */
  onOpenInDesign?: () => void;
}

export function AnyDesignView(props: OpenDesignProps) {
  const kind = useDesignKind(props.node.id);
  if (!kind) {
    // design.json is read once per version, so this is a moment at most.
    return (
      <div className="flex flex-1 items-center justify-center bg-muted dark:bg-sidebar" aria-busy="true" aria-label="Loading">
        <Skeleton className="size-40" />
      </div>
    );
  }
  if (kind.id === "ui") return <DesignView {...props} />;
  return <KindDesignView key={props.node.id} {...props} kindRef={kind} />;
}

function KindDesignView({ node, leading, onAncestor, onOpenInDesign, kindRef }: OpenDesignProps & { kindRef: Exclude<DesignKindRef, { id: "ui" }> }) {
  const kind = kindRef.id === "unknown" ? null : designKind(kindRef.id);
  const { session, state, design, canEdit, writeFile, savePreview } = useKindDesign(node, kind?.sourceFiles ?? []);
  const runner = useKindRunner(kindRef.id === "unknown" ? kindRef.name : kindRef.id);
  // preview.png, kept current while someone who can edit has it open (./preview-refresh.ts).
  useKindPreviewRefresh({ node, kind, design, files: state, runner, canEdit, savePreview });
  const onExport = kind?.onExport ? (format: string | null) => kind.onExport!({ design, runner, format, writeFile, download: downloadBytes }) : undefined;
  return (
    <KindViewFrame
      kind={kind}
      kindName={kindRef.id === "unknown" ? kindRef.name : kindRef.id}
      design={design}
      runner={runner}
      canEdit={canEdit}
      saveState={state.saveState}
      conflict={state.conflict}
      onRetry={() => session.flush()}
      onShowTheirs={(file) => session.showTheirs(file)}
      onKeepMine={(file) => session.keepMine(file)}
      onSet={(file, text) => session.set(file, text)}
      write={(file, text) => session.write(file, text)}
      onSaveNow={() => session.flush()}
      onExport={onExport}
      renderBar={(trailing) => <Breadcrumb node={node} leading={leading} onAncestor={onAncestor} className={cn("pr-2", leading ? "pl-2" : "pl-4")} trailing={trailing} />}
      presence={<DocPresence nodeId={node.id} />}
      ask={<AskAboutFileButton node={node} />}
      more={(extra) => <FileMenu node={node} extra={extra} />}
      onOpenInDesign={onOpenInDesign}
    />
  );
}
