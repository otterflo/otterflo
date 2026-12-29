import { useQuery } from "@tanstack/react-query";
import { Link, useNavigate, useParams, useRouterState, useSearch } from "@tanstack/react-router";
import { useCallback, useEffect, useState } from "react";
import { designDisplayName } from "@otterflo/design";
import { ColorIcon } from "@otterflo/ui/components/color-icon";
import { ShortcutScope } from "@otterflo/ui/components/kbd";
import { Crumbs } from "@otterflo/ui/components/page-header";
import { Spinner } from "@otterflo/ui/components/spinner";
import { MissingPage } from "@/features/empty/missing-page";
import { missingName } from "@/features/empty/missing-name";
import { useActiveWorkspace } from "@/lib/api/use-workspace";
import { at, idFromSlug } from "@/lib/links";
import { readTrail } from "@/lib/navigation-trail";
import { useTreeState, useWorkspaceStorage } from "@/lib/storage/workspace-storage";
import { childrenOf, getNode, type TreeNode, type TreeState } from "@/lib/tree/tree-state";
import { chatQuery } from "@/features/chats/api";
import { designOf } from "@/features/files/open-node";
import { useTabAbout } from "@/features/files/files-about";
import { menuIcon } from "@/features/icons/drawings";
import { PageTop } from "@/shell/page-top";
import { AnyDesignView } from "../kinds/open-design";
import type { WayBack } from "../open-menu";
import { isBrandKit } from "./brand-kits";
import { KitPage } from "./kit-page";
import { artboardIn, designOrigin, designRedirect, type DesignOrigin, type DesignSearch } from "./routing";
import { useShowFolder } from "./use-show-folder";
import { keepFileInHome } from "@/features/home/home-keeps";
import { isDesignNode } from "@/features/files/display-name";

/*
 * A design, or a brand kit, open in Designs (contracts/design.md, "Where a design opens"):
 * `/w/{ws}/design/{name}-{id}`. Its ··· starts with the way back to the page this tab came from, and the
 * folders in the design's place open Home at that folder.
 */

/** How long a folder made a moment ago may wait for its design.json before it counts as a folder. */
const FRESH_WAIT_MS = 5_000;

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
    if (!redirect) return;
    const artboard = artboardIn(state, params.design);
    void navigate({ ...redirect, search: (previous: Record<string, unknown>) => ({ ...previous, ...(artboard ? { artboard } : {}) }), replace: true });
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
  if (redirect) return null;
  if (isOpenable(state, node)) return <OpenDesign key={node.id} design={node} />;
  return isBrandKit(state, node.id) ? <OpenKit key={node.id} node={node} /> : null;
}

const isOpenable = (state: TreeState, node: TreeNode) => designOf(state, node.id)?.id === node.id;

/** The id isn't a design the person can open: deleted, moved out of reach, or never theirs. */
function DesignGone() {
  const address = useRouterState({ select: (router) => router.location.pathname });
  return (
    <div className="flex min-h-0 flex-1 flex-col bg-background">
      <PageTop>
        <Crumbs items={[{ icon: <ColorIcon name={menuIcon("design")} />, label: "All designs", render: <Link {...at.designs()} /> }, { label: "Not here" }]} />
      </PageTop>
      <MissingPage name={missingName(address)} />
    </div>
  );
}

function OpenKit({ node }: { node: TreeNode }) {
  return <KitPage node={node} onAncestor={useShowFolder()} />;
}

function OpenDesign({ design }: { design: TreeNode }) {
  const { workspace } = useActiveWorkspace();
  const state = useTreeState();
  // For the chat beside it: this design, and the layer picked in it.
  useTabAbout(design.id);
  // The page this tab came from, read once when the design opens.
  const [origin] = useState<DesignOrigin | null>(() =>
    designOrigin(readTrail(), { workspaceSlug: workspace.slug, isThisDesign: (nodeId) => designOf(state, nodeId)?.id === design.id }),
  );

  const back = useWayBack(origin);
  const showFolder = useShowFolder();

  // The artboard a link asked for. Once it shows, the address is the design's again: the same link works twice.
  const { artboard } = useSearch({ strict: false }) as DesignSearch;
  const navigate = useNavigate();
  const onShown = useCallback(
    () => void navigate({ to: ".", search: (previous: Record<string, unknown>) => ({ ...previous, artboard: undefined }), replace: true }),
    [navigate],
  );

  return (
    // The page's scope: the plug-ins' keys use it.
    <ShortcutScope page className="flex min-h-0 min-w-0 flex-1 flex-col bg-background">
      {/* The canvas, or KindView for a CAD model or a circuit board (../kinds). */}
      <AnyDesignView node={design} back={back} onAncestor={showFolder} show={artboard ?? null} onShown={onShown} />
    </ShortcutScope>
  );
}

/** The page this tab came from, by its name; every design when there is none. */
function useWayBack(origin: DesignOrigin | null): WayBack {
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
  return { label, go: () => void (origin ? navigate({ href: origin.href }) : navigate(at.designs())) };
}
