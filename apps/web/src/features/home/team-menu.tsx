import { useNavigate } from "@tanstack/react-router";
import { useRef } from "react";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from "@otterflo/ui/components/dropdown-menu";
import { HeaderButton } from "@otterflo/ui/components/page-header";
import { CheckListIcon, FolderAddIcon, HugeiconsIcon, NoteAddIcon, PaintBoardIcon, PlugSocketIcon, Upload01Icon } from "@otterflo/ui/lib/icons";
import { openNewDesign } from "@/features/design/new-design/store";
import { NEW_PAGE_NAME } from "@/features/files/display-name";
import { freeName } from "@/features/files/tree-ops";
import { useFileActions } from "@/features/files/use-file-actions";
import { useCanWrite } from "@/features/files/use-teams";
import { tasksUi } from "@/features/tasks/tasks-ui";
import type { Team } from "@/lib/api/types";
import { at } from "@/lib/links";
import { useTreeState } from "@/lib/storage/workspace-storage";

/** ··· on a team folder's page: what can be made in it. Not there for someone who can only read it. */
export function TeamMenu({ team, canAddPlugins }: { team: Team; canAddPlugins: boolean }) {
  const tree = useTreeState();
  const actions = useFileActions();
  const navigate = useNavigate();
  const canWrite = useCanWrite()(team.rootId);
  const upload = useRef<HTMLInputElement>(null);
  if (!canWrite && !canAddPlugins) return null;
  return (
    <>
      <DropdownMenu>
        <DropdownMenuTrigger render={<HeaderButton label="More" />} />
        <DropdownMenuContent align="end" className="w-auto min-w-48">
          {canWrite ? (
            <>
              <DropdownMenuItem onClick={() => void actions.create(team.rootId, freeName(tree, team.rootId, NEW_PAGE_NAME), "file")}>
                <HugeiconsIcon icon={NoteAddIcon} strokeWidth={1.5} />
                New page
              </DropdownMenuItem>
              <DropdownMenuItem onClick={() => openNewDesign(team.rootId)}>
                <HugeiconsIcon icon={PaintBoardIcon} strokeWidth={1.5} />
                New design
              </DropdownMenuItem>
              <DropdownMenuItem onClick={() => tasksUi.openQuickCreate({ teamId: team.id })}>
                <HugeiconsIcon icon={CheckListIcon} strokeWidth={1.5} />
                New task
              </DropdownMenuItem>
              <DropdownMenuItem onClick={() => void actions.create(team.rootId, freeName(tree, team.rootId, "New folder"), "folder")}>
                <HugeiconsIcon icon={FolderAddIcon} strokeWidth={1.5} />
                New folder
              </DropdownMenuItem>
              <DropdownMenuItem onClick={() => upload.current?.click()}>
                <HugeiconsIcon icon={Upload01Icon} strokeWidth={1.5} />
                Upload files
              </DropdownMenuItem>
            </>
          ) : null}
          {canWrite && canAddPlugins ? <DropdownMenuSeparator /> : null}
          {canAddPlugins ? (
            <DropdownMenuItem onClick={() => void navigate({ ...at.teamspace(team), hash: "plugins" })}>
              <HugeiconsIcon icon={PlugSocketIcon} strokeWidth={1.5} />
              Plugins for this folder
            </DropdownMenuItem>
          ) : null}
        </DropdownMenuContent>
      </DropdownMenu>
      <input
        ref={upload}
        type="file"
        multiple
        hidden
        onChange={(event) => {
          const picked = [...(event.target.files ?? [])];
          event.target.value = "";
          if (picked.length === 0) return;
          void actions.upload(team.rootId, picked).then((nodes) => {
            if (nodes[0]) actions.open(nodes[0].id);
          });
        }}
      />
    </>
  );
}
