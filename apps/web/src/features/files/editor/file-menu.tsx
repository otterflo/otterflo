import { useEffect, useMemo, useRef, useState, type ReactNode, type Ref } from "react";
import { Button } from "@otterflo/ui/components/button";
import { Command, CommandDialog, CommandEmpty, CommandInput, CommandItem, CommandList } from "@otterflo/ui/components/command";
import { Dialog, DialogClose, DialogContent, DialogFooter, DialogHeader, DialogTitle } from "@otterflo/ui/components/dialog";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuShortcut,
  DropdownMenuTrigger,
} from "@otterflo/ui/components/dropdown-menu";
import { Input } from "@otterflo/ui/components/input";
import { toast } from "@otterflo/ui/components/sonner";
import { Tooltip, TooltipContent, TooltipTrigger } from "@otterflo/ui/components/tooltip";
import {
  Delete02Icon,
  Download04Icon,
  Folder01Icon,
  FolderMoveToIcon,
  HistoryIcon,
  HugeiconsIcon,
  Link01Icon,
  MoreHorizontalIcon,
  PencilEdit02Icon,
  SmileIcon,
  type IconSvgElement,
} from "@otterflo/ui/lib/icons";
import { formatShortcut } from "@otterflo/ui/lib/shortcuts";
import { useActiveWorkspace } from "@/lib/api/use-workspace";
import { useTreeState } from "@/lib/storage/workspace-storage";
import { childrenOf, getNode, type TreeNode, type TreeState } from "@/lib/tree/tree-state";
import { FolderIconDialog, iconNodeId } from "@/features/icons";
import { DeleteDialog } from "../delete-dialog";
import { displayName, fileRole, isDesignNode, isOneItemFolder, renamedName, renameParts } from "../display-name";
import { fileLink } from "../explorer";
import { filesStore } from "../files-store";
import { isPrivateRootId } from "../my-files";
import { checkMove } from "../tree-ops";
import { useFileActions } from "../use-file-actions";
import { useCanWrite, useTeamsByRoot } from "../use-teams";

/*
 * The ··· at the end of the bar above an open file (First Light, "File header (unified)"): the
 * same items for every kind of file, in the same groups. Change icon, Copy link, Download and
 * Version history; Rename and Move to…; then Delete. A kind with items of its own (a design's
 * Undo and Redo, a page's Doc keys) puts them first, above a separator. What the person can't do
 * is there but disabled: a folder they can only read, a design's download and history.
 *
 * Each item does what the tree's menu and the tab's menu do: Delete asks exactly as the tree
 * does, Version history opens the history drawer, Change icon is the tree's icon dialog.
 */

export type FileMenuItemId = "change-icon" | "copy-link" | "download" | "history" | "rename" | "move" | "delete";

export interface FileMenuEntry {
  id: string;
  label: string;
  icon?: IconSvgElement;
  /** A mark of its own in place of `icon` (a task file's icon). */
  mark?: ReactNode;
  /** What the item shows in place of its icon and label, when it says more (Start fresh's two lines). */
  content?: ReactNode;
  className?: string;
  /** Shown at the right, such as `mod+z`. */
  shortcut?: string;
  disabled?: boolean;
  destructive?: boolean;
  onSelect: () => void;
}

/** What the person may do to the file here. */
export interface FileMenuAbilities {
  /** They can change the folder it is in. */
  write: boolean;
  /** It is a file, with versions and content to download (a design is a folder: neither). */
  file: boolean;
  /** It can move: false for a project.md, which belongs to its project's folder. */
  move: boolean;
}

/** The common items, in their groups and order. */
export function fileMenuGroups(can: FileMenuAbilities, on: Record<FileMenuItemId, () => void>): FileMenuEntry[][] {
  return [
    [
      { id: "change-icon", label: "Change icon", icon: SmileIcon, disabled: !can.write, onSelect: on["change-icon"] },
      { id: "copy-link", label: "Copy link", icon: Link01Icon, onSelect: on["copy-link"] },
      { id: "download", label: "Download", icon: Download04Icon, disabled: !can.file, onSelect: on.download },
      { id: "history", label: "Version history", icon: HistoryIcon, disabled: !can.file, onSelect: on.history },
    ],
    [
      { id: "rename", label: "Rename", icon: PencilEdit02Icon, disabled: !can.write, onSelect: on.rename },
      { id: "move", label: "Move to…", icon: FolderMoveToIcon, disabled: !can.write || !can.move, onSelect: on.move },
    ],
    [{ id: "delete", label: "Delete", icon: Delete02Icon, disabled: !can.write, destructive: true, onSelect: on.delete }],
  ];
}

/** The ··· button and its menu: the groups in order, with a separator between each. */
export function FileMenuView({ groups, triggerRef, defaultOpen }: { groups: readonly (readonly FileMenuEntry[])[]; triggerRef?: Ref<HTMLButtonElement>; defaultOpen?: boolean }) {
  const shown = groups.filter((group) => group.length > 0);
  return (
    <DropdownMenu defaultOpen={defaultOpen}>
      <Tooltip>
        <TooltipTrigger render={<DropdownMenuTrigger render={<Button ref={triggerRef} variant="ghost" size="icon" aria-label="More" />} />}>
          <HugeiconsIcon icon={MoreHorizontalIcon} strokeWidth={1.5} />
        </TooltipTrigger>
        <TooltipContent>More</TooltipContent>
      </Tooltip>
      <DropdownMenuContent align="end" className="w-56">
        {shown.map((group, index) => (
          <FileMenuGroup key={group[0]!.id} group={group} separated={index > 0} />
        ))}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

function FileMenuGroup({ group, separated }: { group: readonly FileMenuEntry[]; separated: boolean }) {
  return (
    <>
      {separated ? <DropdownMenuSeparator /> : null}
      {group.map((entry) => (
        <DropdownMenuItem
          key={entry.id}
          data-menu-item={entry.id}
          disabled={entry.disabled}
          variant={entry.destructive ? "destructive" : undefined}
          className={entry.className}
          onClick={entry.onSelect}
        >
          {entry.content ?? (
            <>
              {entry.mark ?? (entry.icon ? <HugeiconsIcon icon={entry.icon} strokeWidth={1.5} /> : null)}
              {entry.label}
              {entry.shortcut ? <DropdownMenuShortcut>{formatShortcut(entry.shortcut)}</DropdownMenuShortcut> : null}
            </>
          )}
        </DropdownMenuItem>
      ))}
    </>
  );
}

/**
 * The ··· of an open file, wired up. `extra` are the kind's own groups, shown first (a design's
 * Undo, Redo, New artboard, Zoom to fit). `linkOf` is the link Copy link copies, where the page
 * has an address of its own (a task's page); by default, the file's.
 */
export function FileMenu({
  node,
  extra = [],
  linkOf,
  triggerRef,
}: {
  node: TreeNode;
  extra?: FileMenuExtra;
  linkOf?: () => string;
  triggerRef?: Ref<HTMLButtonElement>;
}) {
  const { workspace } = useActiveWorkspace();
  const state = useTreeState();
  const actions = useFileActions();
  const canWrite = useCanWrite();
  const { byRoot } = useTeamsByRoot();
  const [dialog, setDialog] = useState<"icon" | "rename" | "move" | "delete" | null>(null);
  const role = fileRole(node, state);
  const design = isDesignNode(node, state);
  // A project.md is its project, as the tree shows it: its icon and its name are the project folder's.
  const project = role === "project" && node.parentId ? (getNode(state, node.parentId) ?? null) : null;
  const named = project ?? node;

  const groups = fileMenuGroups(
    { write: canWrite(node.rootId, node.id), file: node.kind === "file" && !design, move: !project },
    {
      "change-icon": () => setDialog("icon"),
      "copy-link": () =>
        void navigator.clipboard
          .writeText(linkOf ? linkOf() : fileLink(workspace.slug, node))
          .then(() => toast.success("Link copied"))
          .catch(() => toast.error("Couldn't copy the link")),
      download: () => void actions.download(node.id),
      history: () => {
        actions.open(node.id);
        filesStore(workspace.id).setHistoryOpen(true);
      },
      rename: () => setDialog("rename"),
      move: () => setDialog("move"),
      delete: () => setDialog("delete"),
    },
  );
  const close = () => setDialog(null);

  return (
    <>
      <FileMenuView groups={[...extra, ...groups]} triggerRef={triggerRef} />
      <FolderIconDialog
        folder={dialog === "icon" ? { id: iconNodeId(node, role), name: displayName(named, state), folder: Boolean(project) } : null}
        onClose={close}
      />
      <RenameDialog node={dialog === "rename" ? named : null} onClose={close} />
      <MoveDialog node={dialog === "move" ? node : null} onClose={close} />
      <DeleteDialog
        node={dialog === "delete" ? node : null}
        label={displayName(node, state)}
        teamName={isPrivateRootId(node.rootId) ? null : (byRoot.get(node.rootId)?.name ?? getNode(state, node.rootId)?.name ?? "")}
        onClose={close}
        onDelete={async (gone) => {
          if (await actions.remove(gone.id)) close();
        }}
      />
    </>
  );
}

/** Rename, as the tree's rename field does it: the whole name, with the part before its ending selected. */
function RenameDialog({ node, onClose }: { node: TreeNode | null; onClose: () => void }) {
  return (
    <Dialog open={node !== null} onOpenChange={(open) => !open && onClose()}>
      {node ? <RenameForm key={node.id} node={node} onClose={onClose} /> : null}
    </Dialog>
  );
}

function RenameForm({ node, onClose }: { node: TreeNode; onClose: () => void }) {
  const actions = useFileActions();
  const parts = renameParts(node.name);
  const [value, setValue] = useState(parts.value);
  const [busy, setBusy] = useState(false);

  async function submit() {
    const name = parts.suffix ? renamedName(node.name, value) : value.trim();
    if (!name) return;
    setBusy(true);
    const ok = await actions.rename(node.id, name);
    setBusy(false);
    if (ok) onClose();
  }

  return (
    <DialogContent className="sm:max-w-[400px]">
      <DialogHeader>
        <DialogTitle>Rename</DialogTitle>
      </DialogHeader>
      <form
        id="rename-file"
        noValidate
        onSubmit={(event) => {
          event.preventDefault();
          void submit();
        }}
      >
        <Input
          aria-label="New name"
          autoFocus
          autoComplete="off"
          spellCheck={false}
          value={value}
          onChange={(event) => setValue(event.target.value)}
          onFocus={(event) => {
            const dot = parts.suffix ? -1 : event.currentTarget.value.lastIndexOf(".");
            event.currentTarget.setSelectionRange(0, dot > 0 ? dot : event.currentTarget.value.length);
          }}
        />
        {parts.suffix ? <p className="pt-1.5 text-xs text-muted-foreground">It keeps its ending, {parts.suffix.toLowerCase()}.</p> : null}
      </form>
      <DialogFooter>
        <DialogClose render={<Button variant="outline" shortcut="escape" />}>Cancel</DialogClose>
        <Button type="submit" form="rename-file" shortcut="mod+enter" loading={busy} disabled={!value.trim()}>
          Rename
        </Button>
      </DialogFooter>
    </DialogContent>
  );
}

/** A folder an item can move to: within its team folder, and not inside itself or a design. */
export interface MoveTarget {
  folder: TreeNode;
  /** Its place, as Files names it: "Fernway › Projects › Spring launch". */
  label: string;
}

/** Where `node` can move: every folder of its team folder that takes it, the team folder first, then in tree order. */
export function moveTargets(state: TreeState, node: TreeNode): MoveTarget[] {
  const root = getNode(state, node.rootId);
  if (!root) return [];
  const targets: MoveTarget[] = [];
  const walk = (folder: TreeNode, trail: string[]) => {
    const label = [...trail, displayName(folder, state)];
    if (folder.id !== node.parentId && checkMove(state, node.id, folder.id) === null) targets.push({ folder, label: label.join(" › ") });
    for (const child of childrenOf(state, folder.id)) {
      // A design or a skill is one item, never a place to put things; the item itself holds nothing of its own to move into.
      if (child.kind !== "folder" || isOneItemFolder(child, state) || child.id === node.id) continue;
      walk(child, label);
    }
  };
  walk(root, []);
  return targets;
}

/**
 * Move to…: a folder of the same team folder, picked from a list to search, as ⌘K looks. Moving
 * to another team folder stays in the tree, where dragging asks first when it ends sharing.
 */
function MoveDialog({ node, onClose }: { node: TreeNode | null; onClose: () => void }) {
  const state = useTreeState();
  const actions = useFileActions();
  const [query, setQuery] = useState("");
  const shown = useRef<TreeNode | null>(null);
  if (node) shown.current = node;
  const current = node ?? shown.current;
  const targets = useMemo(() => (node ? moveTargets(state, node) : []), [state, node]);
  const words = query.trim().toLowerCase();
  const matching = words ? targets.filter((target) => target.label.toLowerCase().includes(words)) : targets;
  useEffect(() => {
    if (node) setQuery("");
  }, [node]);

  return (
    <CommandDialog open={node !== null} onOpenChange={(open) => !open && onClose()} title={`Move “${current ? displayName(current, state) : ""}” to a folder`}>
      <Command resetKey={query}>
        <CommandInput autoFocus aria-label="Folder" placeholder={`Move “${current ? displayName(current, state) : ""}” to…`} value={query} onChange={(event) => setQuery(event.target.value)} />
        <CommandList className="max-h-80">
          {matching.length === 0 ? <CommandEmpty>No folder by that name</CommandEmpty> : null}
          {matching.map((target) => (
            <CommandItem
              key={target.folder.id}
              value={target.folder.id}
              icon={<HugeiconsIcon icon={Folder01Icon} strokeWidth={1.5} />}
              onSelect={() => {
                if (!node) return;
                onClose();
                void actions.move(node.id, target.folder.id);
              }}
            >
              {target.label}
            </CommandItem>
          ))}
        </CommandList>
      </Command>
    </CommandDialog>
  );
}

/** A kind's own items for the ···: groups shown above the common ones. */
export type FileMenuExtra = readonly (readonly FileMenuEntry[])[];
