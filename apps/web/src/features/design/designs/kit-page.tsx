import { useMemo } from "react";
import { Crumbs, HeaderButton } from "@otterflo/ui/components/page-header";
import { DropdownMenu, DropdownMenuContent, DropdownMenuTrigger } from "@otterflo/ui/components/dropdown-menu";
import { ShortcutScope } from "@otterflo/ui/components/kbd";
import { ColorsIcon } from "@otterflo/ui/lib/icons";
import { usePageAbout } from "@/features/chats/beside/about";
import { bringChat } from "@/features/chats/beside/moves";
import { displayName } from "@/features/files/display-name";
import { folderOfTab } from "@/features/files/files-about";
import { FolderMark } from "@/features/files/folder-mark";
import { useCanWrite } from "@/features/files/use-teams";
import { useActiveWorkspace } from "@/lib/api/use-workspace";
import { useTreeState } from "@/lib/storage/workspace-storage";
import { ancestorsOf, type TreeNode } from "@/lib/tree/tree-state";
import { PageTop } from "@/shell/page-top";
import { aboutDesign } from "../about-design";
import { KitContent, KitViewChoice, useKitView } from "../brand-kit/kit-view";
import { DesignTime } from "../history/design-time";
import { useHistoryPane } from "../history/use-history-pane";
import { listBrandKits } from "./brand-kits";
import { DesignMenuItems } from "./design-menu";
import { useSeenWhenLeft } from "./seen";

/** A brand kit, open in Designs: where it is, the kit or its files, when it changed last, and its menu. */
export function KitPage({ node, onAncestor }: { node: TreeNode; onAncestor: (folder: TreeNode) => void }) {
  const state = useTreeState();
  const { workspace } = useActiveWorkspace();
  const canWrite = useCanWrite();
  const kit = useMemo(() => listBrandKits(state, workspace.name).find((each) => each.node.id === node.id)!, [state, workspace.name, node.id]);
  const [shows, setShows] = useKitView(node.id);
  const canEdit = canWrite(node.rootId, node.id);
  const design = { id: node.id, name: kit.stem, rootId: node.rootId };
  const history = useHistoryPane({ design, canEdit });
  usePageAbout(aboutDesign(design, 0, canEdit), folderOfTab(node.id, { tree: state, teams: [] }));
  useSeenWhenLeft(node.id);
  return (
    <ShortcutScope page className="flex min-h-0 min-w-0 flex-1 flex-col bg-background">
      <PageTop
        actions={
          <>
            {history.page ? null : <KitViewChoice value={shows} onChange={setShows} />}
            <DesignTime designId={node.id} history={history} />
            <DropdownMenu>
              <DropdownMenuTrigger render={<HeaderButton label="More" />} />
              <DropdownMenuContent align="end" className="w-52">
                <DesignMenuItems design={kit} onAsk={bringChat} />
              </DropdownMenuContent>
            </DropdownMenu>
          </>
        }
      >
        <Crumbs
          items={[
            ...ancestorsOf(state, node.id).map((folder, index) => ({
              icon: index === 0 ? <FolderMark folder={folder} state={state} /> : undefined,
              label: displayName(folder, state),
              onClick: () => onAncestor(folder),
            })),
            { icon: ColorsIcon, label: kit.stem },
          ]}
        />
      </PageTop>
      {history.page ?? <KitContent node={node} shows={shows} />}
    </ShortcutScope>
  );
}
