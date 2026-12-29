import { useNavigate } from "@tanstack/react-router";
import { at } from "@/lib/links";
import { useActiveWorkspace } from "@/lib/api/use-workspace";
import { useWorkspaceStorage } from "@/lib/storage/workspace-storage";
import { ancestorsOf, type TreeNode } from "@/lib/tree/tree-state";
import { filesStore } from "@/features/files/files-store";
import { isHome } from "@/features/files/home/home-tab";

/** How long the way to a folder on Home watches for the arrival there. */
const ARRIVAL_MS = 3_000;

/** Shows a folder on Home, open and selected (its tabs stay as they were). */
export function useShowFolder(): (folder: TreeNode) => void {
  const { workspace } = useActiveWorkspace();
  const storage = useWorkspaceStorage();
  const navigate = useNavigate();
  return (folder) => {
    const store = filesStore(workspace.id);
    const reveal = () => {
      // As the tree is now: the folder can be younger than the page that shows it.
      const above = storage ? ancestorsOf(storage.tree.getState(), folder.id) : [];
      store.expand([...above.map((ancestor) => ancestor.id), folder.id]);
      store.select(folder.id);
    };
    reveal();
    // Arriving there selects Home's own row (features/files/home): the folder is selected again right after that, once.
    const stop = store.subscribe(() => {
      if (!isHome(store.getSnapshot().selectedId)) return;
      stop();
      reveal();
    });
    setTimeout(stop, ARRIVAL_MS);
    void navigate(at.home());
  };
}
