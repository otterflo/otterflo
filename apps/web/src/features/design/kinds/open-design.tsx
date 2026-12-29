import { designDisplayName } from "@otterflo/design";
import { useState } from "react";
import { usePointedAt } from "@/features/chats/beside/about";
import type { TreeNode } from "@/lib/tree/tree-state";
import { Breadcrumb } from "@/features/files/editor/file-bar";
import { DocPresence } from "@/features/live/doc-presence";
import { aboutKindParts } from "../about-design";
import { DesignView } from "../design-view";
import { useSeenWhenLeft } from "../designs/seen";
import { ShareLink, useShareWithPeople } from "../export/share-link";
import { DesignTime } from "../history/design-time";
import { useHistoryPane } from "../history/use-history-pane";
import { OpenDesignMenu, type WayBack } from "../open-menu";
import { useDesignKind, type DesignKindRef } from "./design-kind";
import { KindViewFrame } from "./kind-view";
import "./load-kinds";
import { designKind, type KindPicked } from "./registry";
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
  /** The page it was opened from, in ··· (designs/design-page.tsx). */
  back?: WayBack;
  /** A folder in the design's place was clicked: show it in Files. */
  onAncestor?: (folder: TreeNode) => void;
  /** In Files: the same design in Designs, in ···. */
  onOpenInDesign?: () => void;
  /** The artboard a link asked for, said back once it shows. A model and a board have none. */
  show?: string | null;
  onShown?: () => void;
}

export function AnyDesignView(props: OpenDesignProps) {
  const kind = useDesignKind(props.node.id);
  if (!kind) {
    // design.json is read once per version, so this is a moment at most.
    return <div className="flex-1 bg-canvas" aria-busy="true" aria-label="Loading" />;
  }
  // By its id: what is picked in one design never stays picked in the next.
  if (kind.id === "ui") return <DesignView key={props.node.id} {...props} />;
  return <KindDesignView key={props.node.id} {...props} kindRef={kind} />;
}

function KindDesignView({ node, back, onAncestor, onOpenInDesign, kindRef }: OpenDesignProps & { kindRef: Exclude<DesignKindRef, { id: "ui" }> }) {
  const kind = kindRef.id === "unknown" ? null : designKind(kindRef.id);
  const { session, state, design, canEdit, writeFile, savePreview } = useKindDesign(node, kind?.sourceFiles ?? []);
  const runner = useKindRunner(kindRef.id === "unknown" ? kindRef.name : kindRef.id);
  useSeenWhenLeft(node.id);
  // preview.png, kept current while someone who can edit has it open (./preview-refresh.ts).
  useKindPreviewRefresh({ node, kind, design, files: state, runner, canEdit, savePreview });
  // Its files are kept in the design too, where the person can put any.
  const onExport = kind?.onExport ? (format: string) => kind.onExport!({ design, runner, format, writeFile: canEdit ? writeFile : async () => {}, download: downloadBytes }) : undefined;

  const itself = { id: node.id, name: designDisplayName(node.name), rootId: node.rootId };
  const history = useHistoryPane({ design: itself, canEdit });
  const people = useShareWithPeople(itself);
  const [picked, setPicked] = useState<KindPicked | null>(null);
  const about = picked && aboutKindParts(itself, picked.parts, canEdit);
  usePointedAt(about && { ...about, onClear: picked.clear });

  return (
    <>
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
        renderBar={(trailing) => <Breadcrumb node={node} onAncestor={onAncestor} trailing={trailing} />}
        presence={<DocPresence nodeId={node.id} />}
        shareLink={(close) => (
          <ShareLink
            design={itself}
            onPeople={() => {
              close();
              people.ask();
            }}
          />
        )}
        time={<DesignTime designId={node.id} history={history} onOpen={() => session.flush()} />}
        history={history}
        onPicked={setPicked}
        more={
          <OpenDesignMenu
            node={node}
            canEdit={canEdit}
            back={back}
            onOpenInDesigns={onOpenInDesign}
            onHistory={() => {
              session.flush();
              if (!history.open) history.toggle();
            }}
          />
        }
      />
      {people.dialog}
    </>
  );
}
