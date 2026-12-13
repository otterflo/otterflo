import { useQuery } from "@tanstack/react-query";
import { useNavigate, useParams } from "@tanstack/react-router";
import { useEffect, useState } from "react";
import { designDisplayName } from "@otterflo/design";
import { Button } from "@otterflo/ui/components/button";
import { ShortcutScope } from "@otterflo/ui/components/kbd";
import { Spinner } from "@otterflo/ui/components/spinner";
import { Tooltip, TooltipContent, TooltipTrigger } from "@otterflo/ui/components/tooltip";
import { ArrowLeft01Icon, HugeiconsIcon } from "@otterflo/ui/lib/icons";
import { DesignIcon } from "@/features/files/file-icon";
import { useActiveWorkspace } from "@/lib/api/use-workspace";
import { at, idFromSlug } from "@/lib/links";
import { readTrail } from "@/lib/navigation-trail";
import { useTreeState, useWorkspaceStorage } from "@/lib/storage/workspace-storage";
import { ancestorsOf, childrenOf, getNode, type TreeNode, type TreeState } from "@/lib/tree/tree-state";
import { chatQuery } from "@/features/chats/api";
import { filesStore } from "@/features/files/files-store";
import { isHome } from "@/features/files/home/home-tab";
import { designOf } from "@/features/files/open-node";
import { EmptyState } from "@/features/tasks/task-bits";
import { AnyDesignView } from "../kinds/open-design";
import { designOrigin, designRedirect, type DesignOrigin } from "./routing";
import { keepFileInHome } from "@/features/home/home-keeps";
import { isDesignNode } from "@/features/files/display-name";

/*
 * A design, open full width in Design (contracts/design.md, "Where a design opens"; W136b):
 * `/w/{ws}/design/{name}-{id}`. The canvas and the design's own panels take the window beside
 * the activity bar. The bar starts with the way back to the page this tab came from, and the
 * folders in the design's place open Files at that folder.
 */

/** How long a folder made a moment ago may wait for its design.json before it counts as a folder. */
const FRESH_WAIT_MS = 5_000;
/** How long the way to a folder in Files watches for Files' arrival at its home. */
const ARRIVAL_MS = 3_000;

export function DesignPage() {
  const params = useParams({ strict: false }) as { design?: string };
  const state = useTreeState();
  const session = useWorkspaceStorage();
  const navigate = useNavigate();
  const id = idFromSlug(params.design);
  const node = id ? getNode(state, id) : undefined;

  // A design made a moment ago (by an agent, say) can reach the tree before its design.json:
  // an empty folder waits a little for it before it is taken for a plain folder.
  const fresh = Boolean(state.loaded && node?.kind === "folder" && !designOf(state, node.id) && childrenOf(state, node.id).length === 0);
  const [waited, setWaited] = useState(false);
  useEffect(() => {
    if (!fresh) return;
    const timer = setTimeout(() => setWaited(true), FRESH_WAIT_MS);
    return () => clearTimeout(timer);
  }, [fresh]);
  const holding = fresh && !waited;

  // Home keeps what you open: the design opens as a tab there too (its editor), in the background.
  const designId = node && isDesignNode(node, state) ? node.id : null;
  const workspaceId = session?.workspaceId ?? null;
  useEffect(() => {
    if (designId && workspaceId) keepFileInHome(workspaceId, designId);
  }, [designId, workspaceId]);

  const redirect = state.loaded && !holding ? designRedirect(state, params.design) : null;
  const redirectKey = redirect ? `${redirect.to}|${redirect.params?.design ?? redirect.params?.file ?? ""}` : null;
  useEffect(() => {
    if (redirect) void navigate({ ...redirect, replace: true });
    // The key says when the place changed.
  }, [redirectKey]);

  if (!state.loaded || !session || holding) {
    return (
      <div className="flex flex-1 items-center justify-center bg-background" aria-busy="true" aria-label="Loading">
        <Spinner variant="current" className="text-muted-foreground" />
      </div>
    );
  }
  if (!node) return <DesignGone />;
  if (redirect || !isOpenable(state, node)) return null;
  return <OpenDesign key={node.id} design={node} />;
}

const isOpenable = (state: TreeState, node: TreeNode) => designOf(state, node.id)?.id === node.id;

/** The id isn't a design the person can open: deleted, moved out of reach, or never theirs. */
function DesignGone() {
  const navigate = useNavigate();
  return (
    <div className="flex min-h-0 flex-1 flex-col bg-background">
      <EmptyState
        icon={<DesignIcon tone="plain" className="size-[18px]" />}
        title="That design isn't here"
        note="It was deleted, or moved somewhere you can't open."
        action={
          <Button size="sm" variant="outline" onClick={() => void navigate(at.designs())}>
            All designs
          </Button>
        }
      />
    </div>
  );
}

function OpenDesign({ design }: { design: TreeNode }) {
  const { workspace } = useActiveWorkspace();
  const state = useTreeState();
  const navigate = useNavigate();
  // The page this tab came from, read once when the design opens.
  const [origin] = useState<DesignOrigin | null>(() =>
    designOrigin(readTrail(), { workspaceSlug: workspace.slug, isThisDesign: (nodeId) => designOf(state, nodeId)?.id === design.id }),
  );

  // A folder of the design's place: Files, with it open and selected (its tabs stay as they were).
  // Files arriving at its home selects Home's row (features/files/home): the folder is selected
  // again right after that, once.
  const showFolder = (folder: TreeNode) => {
    const store = filesStore(workspace.id);
    const reveal = () => {
      store.expand([...ancestorsOf(state, folder.id).map((ancestor) => ancestor.id), folder.id]);
      store.select(folder.id);
    };
    reveal();
    const stop = store.subscribe(() => {
      if (!isHome(store.getSnapshot().selectedId)) return;
      stop();
      reveal();
    });
    setTimeout(stop, ARRIVAL_MS);
    void navigate(at.home());
  };

  return (
    // The page's scope: the Keep and Rewind bar's keys and the plug-ins' buttons use it.
    <ShortcutScope page className="flex min-h-0 min-w-0 flex-1 flex-col bg-background">
      {/* The canvas, or KindView for a CAD model or a circuit board (../kinds). */}
      <AnyDesignView node={design} leading={<BackButton origin={origin} />} onAncestor={showFolder} />
    </ShortcutScope>
  );
}

/** The way back: the page this tab came from, by its name; every design when there is none. */
function BackButton({ origin }: { origin: DesignOrigin | null }) {
  const navigate = useNavigate();
  const state = useTreeState();
  const chat = useQuery({ ...chatQuery(origin?.kind === "chat" ? (origin.id ?? "") : ""), enabled: origin?.kind === "chat" && Boolean(origin.id) });
  const other = origin?.kind === "design" && origin.id ? getNode(state, origin.id) : undefined;
  const label =
    origin?.kind === "chat"
      ? chat.data?.title?.trim() || origin.label
      : origin?.kind === "design" && other
        ? designDisplayName(other.name)
        : (origin?.label ?? "Designs");
  const back = () => void (origin ? navigate({ href: origin.href }) : navigate(at.designs()));
  return (
    <>
      <Tooltip>
        <TooltipTrigger render={<Button variant="ghost" size="sm" aria-label={`Back to ${label}`} onClick={back} className="max-w-48 text-muted-foreground hover:text-foreground" />}>
          <HugeiconsIcon icon={ArrowLeft01Icon} strokeWidth={1.75} data-icon="inline-start" />
          <span className="truncate">{label}</span>
        </TooltipTrigger>
        <TooltipContent>Back to {label}</TooltipContent>
      </Tooltip>
      <span aria-hidden className="h-4 w-px shrink-0 bg-border" />
    </>
  );
}
