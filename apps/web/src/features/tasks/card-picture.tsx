import { ColorIcon } from "@otterflo/ui/components/color-icon";
import { DesignImage } from "@/features/chats/item-cards/records/pictures";
import { menuIcon } from "@/features/icons/drawings";
import { useActiveWorkspace } from "@/lib/api/use-workspace";
import { useTreeState } from "@/lib/storage/workspace-storage";
import { pictureOf } from "./task-picture";
import type { TaskSummary } from "./types";

/** What a task on a board looks like so far: the first artboard of its design, read only near the screen. */
export function CardPicture({ task }: { task: TaskSummary }) {
  const { workspace } = useActiveWorkspace();
  const tree = useTreeState();
  const design = pictureOf(task, tree);
  if (!design) return null;
  return (
    <span aria-hidden className="relative flex h-[88px] shrink-0 overflow-hidden rounded-md bg-canvas">
      <DesignImage
        designId={design}
        workspaceId={workspace.id}
        tree={tree}
        fallback={
          <span className="flex flex-1 items-center justify-center">
            <ColorIcon name={menuIcon("design")} size={20} />
          </span>
        }
      />
    </span>
  );
}
