import { useRef } from "react";
import { ColorIcon } from "@otterflo/ui/components/color-icon";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from "@otterflo/ui/components/dropdown-menu";
import { toast } from "@otterflo/ui/components/sonner";
import { HugeiconsIcon, Upload01Icon } from "@otterflo/ui/lib/icons";
import { openNewDesign } from "@/features/design/new-design/store";
import { NEW_PAGE_NAME } from "@/features/files/display-name";
import { filesStore } from "@/features/files/files-store";
import { isMyFilesRoot } from "@/features/files/my-files";
import { freeName } from "@/features/files/tree-ops";
import { useCanWrite, useTeamsByRoot } from "@/features/files/use-teams";
import { useFileActions } from "@/features/files/use-file-actions";
import { tasksUi } from "@/features/tasks/tasks-ui";
import type { Team } from "@/lib/api/types";
import { useActiveWorkspace } from "@/lib/api/use-workspace";
import { useTreeState } from "@/lib/storage/workspace-storage";
import { getNode, shareRoots, type TreeState } from "@/lib/tree/tree-state";
import { NewRow } from "./activity-side-panel";
import { useAskOnHome } from "./chats-section";
import { sectionOf } from "./collapse-folders";
import { useOpenSection } from "./ui-settings";

/** Where something new goes when no folder was named: the person's Private folder, or General when they have none. */
export function newThingsFolder(state: TreeState, teamsByRoot: ReadonlyMap<string, Pick<Team, "isGeneral">>): string | null {
  const roots = shareRoots(state);
  return (roots.find(isMyFilesRoot) ?? roots.find((root) => teamsByRoot.get(root.id)?.isGeneral))?.id ?? null;
}

/**
 * Home's "+ New": a chat, which starts in the box on Home, or a page, a design, a task, a folder or
 * files from the computer, made in the person's Private folder and opened. A folder gets its name in the
 * tree, as New folder does everywhere else in the panel.
 */
export function HomeNewMenu() {
  const { workspace } = useActiveWorkspace();
  const openSection = useOpenSection(workspace.id);
  const askOnHome = useAskOnHome();
  const state = useTreeState();
  const { byRoot } = useTeamsByRoot();
  const canWrite = useCanWrite();
  const actions = useFileActions();
  const upload = useRef<HTMLInputElement>(null);
  const folderId = newThingsFolder(state, byRoot);
  const folder = folderId ? getNode(state, folderId) : undefined;

  // The menu gives the focus back to "+ New" as it closes. A message box, a dialog or a name's field that opened has it by then.
  const keepsFocus = useRef(false);
  const takesFocus = (run: () => void) => () => {
    keepsFocus.current = true;
    run();
  };
  /** Runs with the folder, or says why it can't. */
  const inFolder = (run: (id: string) => void) => () => {
    if (!folder) return;
    if (!canWrite(folder.rootId, folder.id)) {
      toast.error(`You can read ${folder.name}, not change it.`);
      return;
    }
    run(folder.id);
  };

  async function newPage(id: string) {
    const page = await actions.create(id, freeName(state, id, NEW_PAGE_NAME), "file");
    // Something new opens for editing, which for a page's file is its Markdown. This one is written as a page.
    if (page) filesStore(workspace.id).setMode(page.id, "preview");
  }

  function newFolder(id: string) {
    // Its name is typed among the section's rows.
    openSection(sectionOf(state, id));
    filesStore(workspace.id).startEdit({ mode: "create", parentId: id, kind: "folder" });
  }

  return (
    <>
      <DropdownMenu onOpenChange={(open) => open && (keepsFocus.current = false)}>
        <DropdownMenuTrigger render={<NewRow label="New" />} />
        <DropdownMenuContent align="start" className="w-48" finalFocus={() => !keepsFocus.current}>
          <DropdownMenuItem onClick={takesFocus(() => void askOnHome())}>
            <ColorIcon name="chats" />
            Chat
          </DropdownMenuItem>
          <DropdownMenuItem disabled={!folder} onClick={inFolder((id) => void newPage(id))}>
            <ColorIcon name="doc" />
            Page
          </DropdownMenuItem>
          <DropdownMenuItem disabled={!folder} onClick={inFolder((id) => takesFocus(() => openNewDesign(id))())}>
            <ColorIcon name="designs" />
            Design
          </DropdownMenuItem>
          <DropdownMenuItem onClick={takesFocus(() => tasksUi.openQuickCreate({}))}>
            <ColorIcon name="tasks" />
            Task
          </DropdownMenuItem>
          <DropdownMenuItem disabled={!folder} onClick={inFolder((id) => takesFocus(() => newFolder(id))())}>
            <ColorIcon name="folder" />
            Folder
          </DropdownMenuItem>
          <DropdownMenuSeparator />
          <DropdownMenuItem disabled={!folder} onClick={inFolder(() => upload.current?.click())}>
            <HugeiconsIcon icon={Upload01Icon} strokeWidth={1.5} />
            Upload files
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
      <input
        ref={upload}
        type="file"
        multiple
        hidden
        tabIndex={-1}
        aria-hidden
        onChange={(event) => {
          const picked = [...(event.target.files ?? [])];
          // The same file can be chosen again.
          event.target.value = "";
          if (!folderId || picked.length === 0) return;
          void actions.upload(folderId, picked).then((nodes) => {
            if (nodes[0]) actions.open(nodes[0].id);
          });
        }}
      />
    </>
  );
}
