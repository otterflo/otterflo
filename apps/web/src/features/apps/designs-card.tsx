import { useCallback, useEffect, useMemo, useState } from "react";
import { cn } from "@otterflo/ui/lib/utils";
import { designCount, listEverything } from "@/features/design/designs/brand-kits";
import { KIT_RATIO, KitTilePicture } from "@/features/design/designs/kit-tile";
import type { DesignEntry } from "@/features/design/designs/list";
import { useShapes } from "@/features/design/designs/shapes";
import { useSteadyOrder } from "@/features/design/designs/steady-order";
import { filesOfDesigns } from "@/features/design/designs/writing";
import { useDesignKinds, type DesignKindRef } from "@/features/design/kinds/design-kind";
import { KindMark } from "@/features/design/kinds/kind-icon";
import { artboardNodes } from "@/features/design/model/design-files";
import type { Size } from "@/features/design/new-design/thumbnails";
import { DesignCover } from "@/features/design/preview/design-cover";
import { useBoxSize } from "@/features/design/use-box-size";
import { TryAgain } from "@/features/files/home/home-section";
import { useActiveWorkspace } from "@/lib/api/use-workspace";
import { at } from "@/lib/links";
import { useTreeState, useTreeSyncStatus, useWorkspaceStorage } from "@/lib/storage/workspace-storage";
import { useAgentActivity } from "@/shell/runtime/workspace-runtime";
import { AppCard, PictureWaits, Quiet, type InMenu } from "./app-card";
import { APPS } from "./apps";
import { designRow } from "./design-row";

/** Designs: the newest pictures of its wall, side by side. */
export function DesignsCard({ inMenu }: { inMenu: InMenu }) {
  const state = useTreeState();
  const { status } = useTreeSyncStatus();
  const session = useWorkspaceStorage();
  const count = state.loaded ? designCount(state) : null;
  const instead =
    count === 0 ? <Quiet>No designs yet</Quiet> : count === null && status === "error" ? <TryAgain onRetry={() => session?.sync.reconnectNow()}>Can't load your designs.</TryAgain> : null;
  return (
    <AppCard
      app={APPS.design}
      line={count ? `${count.toLocaleString("en-US")} ${count === 1 ? "design" : "designs"}` : null}
      inMenu={inMenu}
      target={at.designs()}
      instead={instead}
      picture={count ? <Newest /> : <PictureWaits />}
    />
  );
}

/** No row has room for more. */
const MOST = 6;
/** A design with no artboard to take a shape from, as on the wall. */
const PLAIN_RATIO = 0.625;
/** How long the row waits for the shapes of the designs. A device knows them after the first visit. */
const SHAPES_WAIT_MS = 800;

function Newest() {
  const { workspace } = useActiveWorkspace();
  const state = useTreeState();
  const { nodes } = useAgentActivity();
  const everything = useMemo(() => listEverything(state, workspace.name), [state, workspace.name]);
  const newest = useSteadyOrder(everything, "apps").slice(0, MOST);
  const ids = newest.flatMap(({ node, isKit }) => (isKit ? [] : [node.id])).join();
  const kinds = useDesignKinds(useMemo(() => (ids ? ids.split(",") : []), [ids]));
  const writing = useMemo(() => filesOfDesigns(state, nodes), [state, nodes]);

  const [box, size] = useBoxSize();
  const { ratios, learn } = useShapes(workspace.id);
  const ratioOf = ({ node, isKit }: DesignEntry) => (isKit ? KIT_RATIO : artboardNodes(state, node.id).length === 0 ? PLAIN_RATIO : ratios[node.id]);
  const [late, setLate] = useState(false);
  useEffect(() => {
    const timer = setTimeout(() => setLate(true), SHAPES_WAIT_MS);
    return () => clearTimeout(timer);
  }, []);
  // A shape is learned as its design is drawn. Until all are known they are drawn out of sight.
  const waits = !late && newest.some((design) => ratioOf(design) === undefined);
  const width = size?.width ?? 0;
  const row = designRow(newest.map((design) => ratioOf(design) ?? 1), width);
  const drawn = !size ? [] : waits ? newest.map((_, index) => ({ index, width: Math.floor(width / newest.length) })) : row.shown;

  return (
    <div className="relative flex min-w-0 flex-1">
      <div ref={box} className={cn("flex min-w-0 flex-1 items-center overflow-hidden", waits ? "opacity-0" : "gap-[18px]", row.full && "justify-between")}>
        {drawn.map(({ index, width }) => {
          const design = newest[index]!;
          return <Picture key={design.node.id} design={design} kind={kinds.get(design.node.id) ?? null} writing={writing.get(design.node.id) ?? null} width={width} height={row.height} onShape={learn} />;
        })}
      </div>
      {waits ? (
        <div className="absolute inset-0 flex">
          <PictureWaits />
        </div>
      ) : null}
    </div>
  );
}

function Picture({
  design,
  kind,
  writing,
  width,
  height,
  onShape,
}: {
  design: DesignEntry;
  kind: DesignKindRef | null;
  writing: ReadonlySet<string> | null;
  width: number;
  height: number;
  onShape: (designId: string, ratio: number) => void;
}) {
  const { workspace } = useActiveWorkspace();
  const state = useTreeState();
  const storage = useWorkspaceStorage()?.storage;
  const { id } = design.node;
  const onSize = useCallback((size: Size | null) => onShape(id, size ? size.height / size.width : PLAIN_RATIO), [onShape, id]);
  const mark = (
    <span className="m-auto flex">
      <KindMark kind={kind} className="size-10" />
    </span>
  );
  return (
    <div data-design={id} className="relative flex shrink-0 overflow-hidden rounded-md bg-card" style={{ width, height }}>
      {design.isKit ? (
        <KitTilePicture design={design} width={width} />
      ) : storage ? (
        <DesignCover storage={storage} workspaceId={workspace.id} state={state} folderId={id} fallback={mark} fit="fill" writing={writing} onSize={onSize} />
      ) : (
        mark
      )}
      {/* Its edge, over the picture whatever its colors, as on the wall. */}
      <span aria-hidden className="pointer-events-none absolute inset-0 rounded-[inherit] border border-foreground/9" />
    </div>
  );
}
