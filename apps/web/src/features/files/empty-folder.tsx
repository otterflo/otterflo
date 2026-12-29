import { useRef, useState, type DragEvent } from "react";
import { Button } from "@otterflo/ui/components/button";
import { ColorIcon } from "@otterflo/ui/components/color-icon";
import { EmptyState } from "@otterflo/ui/components/empty-state";
import { ShortcutScope } from "@otterflo/ui/components/kbd";
import { HugeiconsIcon, Upload01Icon } from "@otterflo/ui/lib/icons";
import { usePageAbout } from "@/features/chats/beside/about";
import { IconGlyph, iconNodeId, parseIcon, useNodeIcon } from "@/features/icons";
import { teamLook, teamVars } from "@/features/icons/team-look";
import type { Team } from "@/lib/api/types";
import { useTreeState } from "@/lib/storage/workspace-storage";
import type { TreeNode } from "@/lib/tree/tree-state";
import { displayName, fileRole } from "./display-name";
import { FileTop, useFolderPlaces } from "./editor/file-bar";
import { TeamFolderSquare } from "./file-icon";
import { folderOfTab } from "./files-about";
import { isPrivateRootId } from "./my-files";
import { NodeIcon } from "./node-icon";
import { useFileActions } from "./use-file-actions";
import { useCanWrite } from "./use-teams";

/** Files from the computer, and not something of the app that is being moved. */
const hasFiles = (event: DragEvent) => event.dataTransfer.types.includes("Files");

/**
 * A folder with nothing in it, opened from the tree: the folder itself, large, and the way to bring files
 * in. They are picked, or dropped anywhere on the page. For somebody who can only read there it only says
 * that it is empty.
 */
export function EmptyFolder({ folder, team }: { folder: TreeNode; team: Team | undefined }) {
  const actions = useFileActions();
  const state = useTreeState();
  const writable = useCanWrite()(folder.rootId, folder.id);
  const name = displayName(folder, state);
  const places = useFolderPlaces(folder);
  // A new chat beside it works where one beside a file in here would: in its project, else in its team folder.
  usePageAbout(null, folderOfTab(folder.id, { tree: state, teams: [] }));
  const input = useRef<HTMLInputElement>(null);
  const [over, setOver] = useState(false);

  const drops = {
    onDragOver: (event: DragEvent) => {
      if (!hasFiles(event)) return;
      event.preventDefault();
      event.dataTransfer.dropEffect = "copy";
      setOver(true);
    },
    onDragLeave: (event: DragEvent) => {
      if (!event.currentTarget.contains(event.relatedTarget as Node | null)) setOver(false);
    },
    onDrop: (event: DragEvent) => {
      setOver(false);
      if (!hasFiles(event)) return;
      event.preventDefault();
      void actions.upload(folder.id, Array.from(event.dataTransfer.files));
    },
  };
  return (
    <section aria-label="Editor" data-pane="file" className="flex min-h-0 min-w-0 flex-1 flex-col bg-background">
      <FileTop id={null} places={places} />
      <ShortcutScope
        page
        data-over={over ? "" : undefined}
        {...(writable ? drops : null)}
        className="relative flex min-h-0 flex-1 flex-col overflow-y-auto after:pointer-events-none after:absolute after:inset-3 after:hidden after:rounded-2xl after:border-2 after:border-dashed after:border-link data-over:after:block"
      >
        <EmptyState
          as="h1"
          picture={<FolderPicture folder={folder} team={team} />}
          title={`Nothing in ${name} yet`}
          note={writable ? "Drop files anywhere here, or pick them." : null}
          action={
            writable ? (
              <Button size="page" shortcut="mod+enter" onClick={() => input.current?.click()}>
                <HugeiconsIcon icon={Upload01Icon} strokeWidth={1.75} data-icon="inline-start" />
                Upload files
              </Button>
            ) : null
          }
        />
        <input
          ref={input}
          type="file"
          multiple
          hidden
          tabIndex={-1}
          onChange={(event) => {
            const files = Array.from(event.target.files ?? []);
            // The same file can be picked again.
            event.target.value = "";
            if (files.length > 0) void actions.upload(folder.id, files);
          }}
        />
      </ShortcutScope>
    </section>
  );
}

/** The folder as the side panel has it: its icon on its team folder's color. As large as the drawings of the other empty pages. */
function FolderPicture({ folder, team }: { folder: TreeNode; team: Team | undefined }) {
  return (
    <div style={team ? teamVars(teamLook(team)) : undefined} className="mb-9 flex h-32 w-46 max-w-full items-center justify-center rounded-2xl bg-(--team-box,var(--muted))">
      <LargeMark folder={folder} team={team} size={64} />
    </div>
  );
}

/** What `FolderMark` draws in a row, larger. */
function LargeMark({ folder, team, size }: { folder: TreeNode; team: Team | undefined; size: number }) {
  const role = fileRole(folder, useTreeState());
  const picked = parseIcon(useNodeIcon(iconNodeId(folder, role)));
  if (isPrivateRootId(folder.id)) return <ColorIcon name="private" size={size} />;
  if (folder.parentId === null) return <TeamFolderSquare team={team} size={size} />;
  return picked ? <IconGlyph value={picked} size={size} /> : <NodeIcon name={folder.name} role={role} className="size-16" />;
}
