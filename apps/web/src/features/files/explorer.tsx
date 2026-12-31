import { useQuery } from "@tanstack/react-query";
import { useNavigate } from "@tanstack/react-router";
import { Fragment, useEffect, useMemo, useRef, useState, type DragEvent, type FocusEvent, type KeyboardEvent, type ReactNode } from "react";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@otterflo/ui/components/alert-dialog";
import { ColorIcon } from "@otterflo/ui/components/color-icon";
import { ContextMenu, ContextMenuContent, ContextMenuTrigger } from "@otterflo/ui/components/context-menu";
import { DropRow } from "@otterflo/ui/components/drop-row";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuShortcut,
  DropdownMenuTrigger,
} from "@otterflo/ui/components/dropdown-menu";
import { RowButton } from "@otterflo/ui/components/panel-row";
import { toast } from "@otterflo/ui/components/sonner";
import {
  Tree,
  TreeAgentWorking,
  TreeReadOnly,
  TreeRow,
  TreeRowInput,
  TreeSyncing,
} from "@otterflo/ui/components/tree";
import { CUT } from "@otterflo/ui/lib/cut-text";
import { Add01Icon, ArrowReloadHorizontalIcon, Delete02Icon, Download04Icon, FileAddIcon, File02Icon, FolderAddIcon, FolderCheckIcon, HistoryIcon, HugeiconsIcon, Link01Icon, PaintBoardIcon, StarIcon, SmileIcon, StarOffIcon, PencilEdit02Icon, Upload01Icon, UserMultipleIcon, ArrowUpRight01Icon } from "@otterflo/ui/lib/icons";
import { formatShortcut, matchesShortcut } from "@otterflo/ui/lib/shortcuts";
import type { TaskStatus } from "@otterflo/ui/lib/tasks";
import { teamsQuery } from "@/lib/api/queries";
import { useActiveWorkspace } from "@/lib/api/use-workspace";
import { composing } from "@/lib/composing";
import { at, urlIn, type FileRef } from "@/lib/links";
import { useTreeState, useTreeSyncStatus, useWorkspaceStorage } from "@/lib/storage/workspace-storage";
import { childrenOf, findChild, getNode, pathOf, type TreeNode } from "@/lib/tree/tree-state";
import { useAgentActivity, useSyncActivity } from "@/shell/runtime/workspace-runtime";
import { isHome } from "./home/home-tab";
import { TeamSourceRows } from "@/features/sources/tree-rows";
import { useProjectProgress, useTaskFiles } from "@/features/tasks/task-files";
import { isBrandKitFolder } from "@/features/design/brand-kit/kit-folder";
import { taskIdFromBranch } from "@/features/github/format";
import type { RepoMount } from "@/features/github/types";
import { RepoBadge, RepoFolderIcon } from "@/features/github/github-bits";
import { askRepoDrop, dropLabel } from "@/features/github/repo-drop-dialog";
import { RepoRowItems, TakeOutDialog } from "@/features/github/repo-menu";
import { useRepoFolders, viewedRef } from "@/features/github/repo-folders";
import { RepoTreeRows } from "@/features/github/repo-view";
import { canManageWorkspace } from "@/features/settings/permissions";
import { NodeFaces } from "@/features/live/node-faces";
import { openNewDesign } from "@/features/design/new-design/store";
import { currentPath, displayName, fileRole, isDesignNode, isOneItemFolder, isProjectsFolderPath, isSkillNode, NEW_PAGE_NAME, PROJECTS_FOLDER_LABEL, renamedName, renameParts } from "./display-name";
import { moveAmongRows, pressTreeRow } from "@/features/side-panel/panel-keys";
import { PanelError, PanelNote, TeamBoxesLoading } from "@/features/side-panel/panel-state";
import { TreeHeading } from "@/features/side-panel/panel-tree";
import { TeamRowsBox } from "@/features/side-panel/team-box";
import { NOT_IN_A_PROJECT } from "@/features/side-panel/teamspace-tree";
import { useFirstFilesFor } from "@/features/onboarding/use-first-day";
import { tasksUi } from "@/features/tasks/tasks-ui";
import { answerDrag, dropFolderOfNode, explorerRows, HIDDEN_ROW, isHiddenName, nodeIdAt, orderedRoots, rowsByTeam, type ExplorerRow } from "./explorer-rows";
import { compactId, readableSlug } from "@/lib/links";
import { useFavoriteActions, useFavorites } from "@/features/side-panel/favorites";
import { openRowMenu } from "@/features/side-panel/row-menu";
import { favoriteTarget } from "@/features/side-panel/favorite-target";
import { FileIcon, FolderIcon, TeamFolderSquare } from "./file-icon";
import { filesStore, useFilesState } from "./files-store";
import { NodeIcon } from "./node-icon";
import { FolderIconDialog, ItemIcon, iconNodeId } from "@/features/icons";
import { ROLE_DRAWINGS } from "@/features/icons/drawings";
import { DOWNLOAD_URL_TYPE, downloadUrlValue, HOVER_DELAY_MS, pageDownloadsBase, useDownloadLinks, type DownloadLinks } from "./drag-out";
import { checkMove, freeName, targetFolderId } from "./tree-ops";
import { useFileActions } from "./use-file-actions";
import { useCanWrite, useTeamsByRoot } from "./use-teams";
import { fromChatsStorage, FromChatsRows, MyFilesSquare } from "./from-chats";
import { CHAT_FILE_DRAG_TYPE, decodeDraggedChatFile, isMyFilesRoot, isPrivateRootId } from "./my-files";
import { ShareItemDialog } from "./share-item-dialog";
import { DeleteDialog } from "./delete-dialog";
import { TreeShared } from "./shared-with-you";
import { peopleLosingShare, sharedByMeQuery, sharedPeopleByNode } from "./shares";
import { copyToFiles } from "@/features/chats/chat-files";
import { usePreviewTabs } from "./preview-tabs";
import { useShowHiddenFiles } from "./hidden-files";

const NODE_DRAG_TYPE = "application/x-otterflo-node";

/** Whether `nodeId` is inside the folder `folderId` (at any depth). */
function isInside(state: Parameters<typeof getNode>[0], nodeId: string, folderId: string): boolean {
  for (let node = getNode(state, nodeId); node?.parentId; node = getNode(state, node.parentId)) if (node.parentId === folderId) return true;
  return false;
}

/**
 * A link that opens a node in Files, where it was copied (contracts/web-addresses.md): a file, or
 * a design in its editor, `/w/{ws}/files/{name}-{id}`.
 */
export function fileLink(workspaceSlug: string, node: FileRef): string {
  return urlIn(workspaceSlug, at.file(node));
}

/** Which of the side panel's file sections a tree draws (contracts/side-panel.md). */
export type FilesTreeScope = "teams" | "private";

/**
 * A file tree in the Home side panel (W04; contracts/side-panel.md): the team folders, for the
 * Team Folders section, each with its rows in a box of its own color, or the person's Private files,
 * for Private. The rows are the folders and files as they are on disk; a teamspace draws its
 * Projects folder as the "Projects" label (its projects right under it, drops and ··· its folder's),
 * then "Not in a project" over the rest, its Tasks folder first, and ends with its Plugins row. A
 * project's Tasks folder comes first in it. Click a file or a design to open it (⌘↵ on a design opens
 * it full width in Design), a folder to open or close it. Drag to move, drop files from the computer
 * to upload, drag a file out of the browser to save a copy on the computer (Chromium, ./drag-out),
 * right-click or ··· for more. Keys: arrows move, over the last row into the section after it, Enter
 * opens, F2 renames, ⌫ deletes, the menu key (or ⇧F10) opens the row's menu.
 */
export function FilesTree({ scope }: { scope: FilesTreeScope }) {
  const { workspace } = useActiveWorkspace();
  const session = useWorkspaceStorage();
  const downloadLinks = useDownloadLinks(session?.storage);
  const state = useTreeState();
  const sync = useTreeSyncStatus();
  const files = useFilesState(workspace.id);
  const store = filesStore(workspace.id);
  const actions = useFileActions();
  // Settings › Account › Appearance: a single click opens a file in the preview tab.
  const [previewTabs] = usePreviewTabs();
  const navigate = useNavigate();
  const { byRoot, order } = useTeamsByRoot();
  // The boxes' colors come from the teams: until they are read, the rows are still loading. When they can't be read, the files still show.
  const teams = useQuery(teamsQuery(workspace.id));
  const teamsLoading = teams.isLoading;
  const canWrite = useCanWrite();
  const agents = useAgentActivity();
  const syncing = useSyncActivity();
  const taskFiles = useTaskFiles();
  const progressOf = useProjectProgress();
  // Folders where a GitHub repo is mounted (W113d, W114a-c, features/github).
  const repos = useRepoFolders(workspace.id, state);

  const favorites = useFavorites(workspace.id);
  const favoriteActions = useFavoriteActions(workspace.id);

  const allRoots = useMemo(() => orderedRoots(state, order), [state, order]);
  const roots = useMemo(() => allRoots.filter((root) => isMyFilesRoot(root) === (scope === "private")), [allRoots, scope]);
  // The side panel's ··· › Show hidden files: dot-named files and folders show, dimmed.
  const showHidden = useShowHiddenFiles();
  const firstFiles = useFirstFilesFor(state);
  const rows = useMemo(
    () =>
      explorerRows(state, roots, files.expanded, files.edit, {
        flatten: scope === "private",
        pluginsFor: (root) => byRoot.has(root.id),
        sourcesFor: (root) => !isMyFilesRoot(root),
        // A teamspace draws its Projects folder as the "Projects" label, as every activity's panel does.
        projectLabelsFor: (root) => scope === "teams" && !isMyFilesRoot(root),
        dropsFor: (root) => scope === "teams" && canWrite(root.id, root.id),
        firstFilesFor: (root) => scope === "teams" && root.id === firstFiles && canWrite(root.id, root.id),
        showHidden,
      }),
    [state, roots, files.expanded, files.edit, scope, byRoot, canWrite, firstFiles, showHidden],
  );
  const general = allRoots.find((root) => byRoot.get(root.id)?.isGeneral) ?? allRoots.find((root) => !isMyFilesRoot(root)) ?? null;
  /** Where a new item or a drop with no folder goes: General for teamspaces, Private itself for Private. */
  const home = scope === "private" ? (roots[0] ?? null) : general;
  // Private's items shared with people (contracts/person-shares.md): a people icon on their rows, and Share in their menus.
  const myFilesRootId = allRoots.find(isMyFilesRoot)?.id ?? null;
  const sharedByMe = useQuery({ ...sharedByMeQuery(workspace.id), enabled: myFilesRootId !== null });
  const sharedPeople = useMemo(() => sharedPeopleByNode(sharedByMe.data), [sharedByMe.data]);
  const [sharing, setSharing] = useState<TreeNode | null>(null);

  const [focusId, setFocusId] = useState<string | null>(null);
  const [menuNodeId, setMenuNodeId] = useState<string | null>(null);
  const [confirmDelete, setConfirmDelete] = useState<TreeNode | null>(null);
  const [takingOut, setTakingOut] = useState<RepoMount | null>(null);
  const [iconFolder, setIconFolder] = useState<{ id: string; name: string } | null>(null);
  const [confirmMove, setConfirmMove] = useState<{ nodeId: string; folderId: string; name: string; people: number; team: string } | null>(null);
  const [dropTargetId, setDropTargetId] = useState<string | null>(null);
  const uploadInput = useRef<HTMLInputElement>(null);
  const uploadTarget = useRef<string | null>(null);
  const expandTimer = useRef<{ id: string; timer: ReturnType<typeof setTimeout> } | null>(null);
  const treeRef = useRef<HTMLDivElement>(null);
  const wentOnFrom = useRef<HTMLElement | null>(null);

  // A first visit opens General in the tree, as on the first-run board (W03); Files Home shows beside it (W139).
  useEffect(() => {
    if (scope !== "teams" || !state.loaded || !general || (files.selectedId !== null && !isHome(files.selectedId)) || files.tabs.tabs.length > 0) return;
    store.expand([general.id]);
  }, [scope, state.loaded, general, files.selectedId, files.tabs.tabs.length, store]);

  // The selected row is in view: back from another activity (Design, say), Files is as the person
  // left it (contracts/design.md, "Where a design opens"), and a row selected from elsewhere (a
  // project card or a favorite folder, shown in the tree) scrolls into view. A row clicked is in
  // view already, so it doesn't move.
  useEffect(() => {
    if (!state.loaded || !files.selectedId || typeof CSS === "undefined") return;
    const id = files.selectedId;
    requestAnimationFrame(() => treeRef.current?.querySelector<HTMLElement>(`[data-node-id="${CSS.escape(id)}"]`)?.scrollIntoView?.({ block: "nearest" }));
  }, [state.loaded, files.selectedId]);

  const busyFolders = useMemo(() => {
    const folders = new Set<string>();
    for (const task of syncing.tasks) if (task.status === "running" && task.parentId) folders.add(task.parentId);
    return folders;
  }, [syncing.tasks]);

  const folderFor = (nodeId: string | null) => targetFolderId(state, nodeId) ?? home?.id ?? null;
  const writable = (nodeId: string | null) => {
    const node = nodeId ? getNode(state, nodeId) : null;
    return node ? canWrite(node.rootId, node.id) : true;
  };

  function startCreate(kind: "file" | "folder", nodeId: string | null = files.selectedId) {
    const parentId = folderFor(nodeId);
    if (!parentId) return;
    if (!writable(parentId)) {
      toast.error("You can read this folder, not change it.");
      return;
    }
    store.startEdit({ mode: "create", parentId, kind });
  }

  /** W74's "New page": `Untitled.md` (or `Untitled 2.md`…) in the folder, opened as a page. */
  async function newPage(nodeId: string | null = files.selectedId) {
    const parentId = folderFor(nodeId);
    if (!parentId) return;
    if (!writable(parentId)) {
      toast.error("You can read this folder, not change it.");
      return;
    }
    const created = await actions.create(parentId, freeName(state, parentId, NEW_PAGE_NAME), "file");
    if (created) store.setMode(created.id, "preview");
  }

  function startUpload(nodeId: string | null = files.selectedId) {
    uploadTarget.current = folderFor(nodeId);
    uploadInput.current?.click();
  }

  /** New › Design (W111): the New design dialog for the folder. */
  function startDesign(nodeId: string | null = files.selectedId) {
    const parentId = folderFor(nodeId);
    if (!parentId) return;
    if (!writable(parentId)) {
      toast.error("You can read this folder, not change it.");
      return;
    }
    openNewDesign(parentId);
  }

  /** A brand kit folder (contracts/design.md, "The brand kit"): it opens its Kit view. */
  const isKitFolder = (node: TreeNode) =>
    isBrandKitFolder(pathOf(state, node.id) ?? node.path, childrenOf(state, node.id).map((child) => child.name));

  function startRename(node: TreeNode) {
    if (node.parentId === null) {
      toast("Rename team folders in Settings, under Team Folders.");
      return;
    }
    if (repos.mountOf(node)) {
      toast("A repo's folder keeps the name it was added with.");
      return;
    }
    store.startEdit({ mode: "rename", nodeId: node.id });
  }

  /** Asks before a file or folder is deleted. A repo's folder isn't: owners and admins take the repo out. */
  function askToRemove(node: TreeNode) {
    const repo = repos.mountOf(node);
    if (!repo) setConfirmDelete(node);
    else if (canManageWorkspace(workspace.role)) setTakingOut(repo);
  }

  /** Open in Designs: the design full width in Designs. Files keeps it open in its tab, selected. */
  function openInDesign(node: TreeNode) {
    actions.show(node.id);
    void navigate(at.design(node));
  }

  function activate(node: TreeNode) {
    const preview = previewTabs;
    setFocusId(node.id);
    // A design is a folder that opens as one file: its editor, here (contracts/design.md, "Where a design opens").
    if (isDesignNode(node, state)) {
      actions.open(node.id, { preview });
      return;
    }
    // A skill is a folder that opens as one item too: its page, in a tab beside the chat (contracts/skills.md, "The skill page").
    if (isSkillNode(node, state)) {
      actions.open(node.id, { preview });
      return;
    }
    if (node.kind === "folder") {
      store.select(node.id);
      // A brand kit opens its Kit view too (W107), and stays open in the tree.
      // A repo folder opens its repo's tab too (W114a).
      if ((isKitFolder(node) || repos.mountOf(node)) && files.tabs.active !== node.id) {
        actions.show(node.id, { preview });
        store.setExpanded(node.id, true);
      } else {
        store.setExpanded(node.id, !files.expanded.has(node.id));
      }
    } else {
      // A single click opens the preview tab, which the next one replaces (./tabs.ts).
      actions.open(node.id, { preview });
    }
  }

  // Keyboard: a roving focus over the visible rows, the Plugins rows included (keyed `plugins:<root>`).
  const keyedRows = rows.flatMap((row): Array<{ key: string; row: Extract<ExplorerRow, { type: "node" | "plugins" }> }> =>
    row.type === "node" ? [{ key: row.node.id, row }] : row.type === "plugins" ? [{ key: pluginsRowKey(row.root.id), row }] : [],
  );
  // Home (W139) isn't a row: with it selected, Tab reaches the tree at its first row.
  const selectedNode = isHome(files.selectedId) ? null : files.selectedId;
  const currentFocus =
    focusId && keyedRows.some((entry) => entry.key === focusId)
      ? focusId
      : selectedNode && keyedRows.some((entry) => entry.key === selectedNode)
        ? selectedNode
        : (keyedRows[0]?.key ?? null);

  function focusRow(id: string | null | undefined) {
    if (!id) return;
    setFocusId(id);
    requestAnimationFrame(() => {
      treeRef.current?.querySelector<HTMLElement>(`[data-row-key="${CSS.escape(id)}"]`)?.focus();
    });
  }

  /**
   * After a name was typed: the keyboard goes on from the row that has it, or from its folder's while
   * something new is being saved, unless something else has the focus by then.
   */
  function goOnFrom(id: string) {
    requestAnimationFrame(() => {
      const focused = document.activeElement;
      if (focused !== document.body && focused !== wentOnFrom.current) return;
      const tree = treeRef.current;
      // Private itself has no row: the one Tab comes to stands in for it.
      const row =
        tree?.querySelector<HTMLElement>(`[data-row-key="${CSS.escape(id)}"]`) ??
        tree?.querySelector<HTMLElement>('[role="treeitem"][tabindex="0"]') ??
        null;
      wentOnFrom.current = row;
      row?.focus();
    });
  }

  /** The row that has the focus by a click, by Tab or by the arrow keys is the one Tab comes back to. */
  function onTreeFocus(event: FocusEvent<HTMLDivElement>) {
    const key = (event.target as HTMLElement).closest<HTMLElement>("[data-row-key]")?.dataset.rowKey;
    if (key) setFocusId(key);
  }

  /** The row ← goes to: the nearest folder above that has a row (a project's is its teamspace's, past the Projects label). */
  function nearestRowAbove(node: TreeNode): string | null {
    for (let id = node.parentId; id; id = getNode(state, id)?.parentId ?? null) if (keyedRows.some((entry) => entry.key === id)) return id;
    return null;
  }

  /** Teamspace plugins (contracts/side-panel.md): the teamspace's page, at its plugins. */
  function openPlugins(root: TreeNode) {
    const team = byRoot.get(root.id);
    if (!team) return;
    const part = readableSlug(team.name);
    const id = compactId(team.id);
    void navigate({ href: `/w/${workspace.slug}/teamspaces/${part ? `${part}-${id}` : id}#plugins` });
  }

  function onTreeKeyDown(event: KeyboardEvent<HTMLDivElement>) {
    if (event.target instanceof HTMLInputElement) return;
    // ↑ and ↓ through every row, those of From chats, a repo and a database too. At the ends the panel goes on.
    if (moveAmongRows(event)) return;
    const target = (event.target as HTMLElement).closest<HTMLElement>("[data-row-key]");
    const index = keyedRows.findIndex((entry) => entry.key === target?.dataset.rowKey);
    const entry = keyedRows[index];
    if (!entry || !target) {
      pressTreeRow(event);
      return;
    }
    switch (event.key) {
      case "ContextMenu":
        event.preventDefault();
        openRowMenu(target);
        return;
      case "F10":
        if (!event.shiftKey) break;
        event.preventDefault();
        openRowMenu(target);
        return;
    }
    if (entry.row.type === "plugins") {
      const root = entry.row.root;
      if (event.key === "Enter" || event.key === " ") {
        event.preventDefault();
        openPlugins(root);
      } else if (event.key === "ArrowLeft") {
        event.preventDefault();
        focusRow(root.id);
      }
      return;
    }
    const node = entry.row.node;
    switch (event.key) {
      case "ArrowRight":
        if (node.kind !== "folder" || isOneItemFolder(node, state)) return;
        event.preventDefault();
        if (!files.expanded.has(node.id)) store.setExpanded(node.id, true);
        else {
          const next = keyedRows[index + 1]?.row;
          // Its first row inside (a teamspace's first project sits under the Projects label).
          if (next?.type === "node" && next.depth > entry.row.depth) focusRow(next.node.id);
        }
        return;
      case "ArrowLeft":
        event.preventDefault();
        if (node.kind === "folder" && files.expanded.has(node.id)) store.setExpanded(node.id, false);
        else focusRow(nearestRowAbove(node));
        return;
      case "Enter":
      case " ":
        event.preventDefault();
        // ⌘↵ on a design opens it full width in Design; ↵ and Space open it here, as a click does.
        if (isDesignNode(node, state) && matchesShortcut(event.nativeEvent, "mod+enter")) openInDesign(node);
        else activate(node);
        return;
      case "F2":
        event.preventDefault();
        startRename(node);
        return;
      case "Delete":
      case "Backspace":
        if (node.parentId === null || (!writable(node.id) && !repos.mountOf(node))) return;
        event.preventDefault();
        askToRemove(node);
        return;
    }
  }

  // Dragging: rows move within their team folder; files from the computer upload.
  function dragKind(event: DragEvent): "node" | "files" | "chatFile" | null {
    const types = Array.from(event.dataTransfer.types);
    if (types.includes(NODE_DRAG_TYPE)) return "node";
    // A file from From chats: always copied out, never moved (contracts/product-api.md, "From chats").
    if (types.includes(CHAT_FILE_DRAG_TYPE)) return "chatFile";
    if (types.includes("Files")) return "files";
    return null;
  }

  /** Over a row, a label or a team folder's box, which is that folder: its edges, and lines in it that are no folder or file. */
  function onRowDragOver(event: DragEvent, node: TreeNode) {
    const kind = dragKind(event);
    const folderId = kind ? dropFolderOfNode(state, node) : null;
    if (!folderId) return;
    // A closed folder opens for a drag that rests on it, not for one that has gone on.
    if (expandTimer.current?.id !== node.id) stopExpanding();
    if (!answerDrag(event, kind === "node" ? "move" : "copy", writable(folderId))) {
      setDropTargetId(null);
      return;
    }
    setDropTargetId(folderId);
    if (folderId === node.id && !files.expanded.has(node.id) && !expandTimer.current) {
      expandTimer.current = { id: node.id, timer: setTimeout(() => store.setExpanded(node.id, true), 600) };
    }
  }

  function stopExpanding() {
    if (expandTimer.current) clearTimeout(expandTimer.current.timer);
    expandTimer.current = null;
  }

  function endDrag() {
    setDropTargetId(null);
    stopExpanding();
  }

  /** A From chats file dropped on a folder: a copy goes there (" 2" when the name is taken); the chat keeps its own. */
  async function copyChatFile(file: NonNullable<ReturnType<typeof decodeDraggedChatFile>>, folderId: string) {
    const from = fromChatsStorage(workspace.id);
    if (!from || !session) return;
    try {
      const saved = await copyToFiles({
        from,
        to: session.storage,
        nodeId: file.nodeId,
        name: file.name,
        folderId,
        taken: (name) => Boolean(findChild(session.tree.getState(), folderId, name)),
      });
      toast.success(`Copied “${saved.name}”`);
    } catch (error) {
      toast.error(`Couldn't copy “${file.name}”`, { description: error instanceof Error ? error.message : undefined });
    }
  }

  function onRowDrop(event: DragEvent, node: TreeNode) {
    const folderId = dropFolderOfNode(state, node);
    endDrag();
    if (!folderId) return;
    event.preventDefault();
    event.stopPropagation();
    if (!writable(folderId)) return;
    const chatFile = decodeDraggedChatFile(event.dataTransfer.getData(CHAT_FILE_DRAG_TYPE));
    if (chatFile) {
      void copyChatFile(chatFile, folderId);
      return;
    }
    const dragged = event.dataTransfer.getData(NODE_DRAG_TYPE);
    const dropped = Array.from(event.dataTransfer.files);
    // Git owns a repo folder: ask first, beside the repo or into it (features/github).
    const repo = repos.containing(folderId);
    if (repo && (dragged || dropped.length > 0)) {
      const beside = repo.folder.parentId;
      const besideNode = beside ? getNode(state, beside) : undefined;
      if (!beside || !besideNode) return;
      const draggedNode = dragged ? getNode(state, dragged) : undefined;
      askRepoDrop({
        workspaceId: workspace.id,
        mount: repo.mount,
        folderName: repo.folder.name,
        besideName: besideNode.name,
        label: dropLabel(draggedNode ? [displayName(draggedNode, state)] : dropped.map((file) => file.name)),
        putBeside: async () => {
          if (!dragged) return (await actions.upload(beside, dropped)).length > 0;
          const problem = checkMove(state, dragged, beside);
          if (problem === "unchanged") return true;
          if (problem) {
            toast.error(problem);
            return false;
          }
          return actions.move(dragged, beside);
        },
      });
      return;
    }
    if (dragged) {
      const problem = checkMove(state, dragged, folderId);
      if (problem === "unchanged") return;
      if (problem) {
        toast.error(problem);
        return;
      }
      // Out of Private into a teamspace: that ends its sharing, so ask first (contracts/person-shares.md).
      const draggedNode = getNode(state, dragged);
      const target = getNode(state, folderId);
      if (draggedNode && target && draggedNode.rootId !== target.rootId && isMyFilesRoot({ id: draggedNode.rootId, parentId: null })) {
        const people = peopleLosingShare(sharedByMe.data, (itemId) => itemId === dragged || isInside(state, itemId, dragged));
        if (people.length) {
          setConfirmMove({ nodeId: dragged, folderId, name: displayName(draggedNode, state), people: people.length, team: byRoot.get(target.rootId)?.name ?? getNode(state, target.rootId)?.name ?? "the team folder" });
          return;
        }
      }
      void actions.move(dragged, folderId);
      return;
    }
    if (dropped.length > 0) void actions.upload(folderId, dropped);
  }

  const groups = useMemo(() => rowsByTeam(rows), [rows]);

  const menuNode = menuNodeId ? getNode(state, menuNodeId) ?? null : null;
  const menuTeam = menuNode?.parentId === null ? byRoot.get(menuNode.id) : undefined;
  const loading = (!state.loaded && (sync.status === "loading" || sync.status === "idle")) || (scope === "teams" && teamsLoading);
  /** Where a file from the computer lands beside the rows. Nowhere while they load: nobody sees yet which folder is which. */
  const ground = home && !loading && writable(home.id) ? home : null;

  const menuFavorite = favoriteTarget(menuNode, state);
  const favoriteOfMenu = menuFavorite
    ? {
        starred: favorites.isFavorite({ kind: "node", id: menuFavorite.id }),
        toggle: (starred: boolean) => favoriteActions.toggle({ kind: "node", id: menuFavorite.id, name: displayName(menuFavorite, state) }, starred),
      }
    : null;

  const drawRow = (row: ExplorerRow): ReactNode =>
    row.type === "create" ? (
      <TreeRow
        key={`create-${row.parentId}`}
        depth={row.depth}
        icon={row.kind === "folder" ? <FolderIcon /> : <FileIcon name="new.txt" />}
      >
        <NameField
          initial={row.kind === "folder" ? "New folder" : "Untitled.txt"}
          label={row.kind === "folder" ? "Folder name" : "File name"}
          onCommit={async (name) => {
            store.startEdit(null);
            const made = name ? await actions.create(row.parentId, name, row.kind) : null;
            if (made) goOnFrom(made.id);
          }}
          onCancel={() => store.startEdit(null)}
          onSettled={() => goOnFrom(row.parentId)}
        />
      </TreeRow>
    ) : row.type === "sources" ? (
      // Databases mounted in an open team folder come first in it (W39, features/sources).
      <TeamSourceRows key={`sources-${row.root.id}`} rootId={row.root.id} depth={row.depth} />
    ) : row.type === "heading" ? (
      row.heading === "projects" ? (
        // The teamspace's real Projects folder, drawn as a label: drops land in it, and its ··· has its actions.
        <TreeHeading
          key={`heading-projects-${row.root.id}`}
          depth={row.depth}
          data-node-id={row.folder.id}
          dropTarget={dropTargetId === row.folder.id}
          onDragOver={(event) => onRowDragOver(event, row.folder)}
          onDrop={(event) => onRowDrop(event, row.folder)}
          onDragEnd={endDrag}
          actions={<LabelMoreButton label="Projects" />}
        >
          {PROJECTS_FOLDER_LABEL}
        </TreeHeading>
      ) : (
        <TreeHeading key={`heading-rest-${row.root.id}`} depth={row.depth}>
          {NOT_IN_A_PROJECT}
        </TreeHeading>
      )
    ) : row.type === "drop" ? (
      // Where the first files go. What is dragged from the tree lands there by the folder's box.
      <DropRow
        key={`drop-${row.root.id}`}
        label="Drop files here"
        level={row.depth}
        onFiles={(files) => void actions.upload(row.root.id, files)}
        onDragEnter={() => setDropTargetId(null)}
      />
    ) : row.type === "plugins" ? (
      <PluginsRow
        key={pluginsRowKey(row.root.id)}
        rowKey={pluginsRowKey(row.root.id)}
        depth={row.depth}
        focusable={currentFocus === pluginsRowKey(row.root.id)}
        onOpen={() => {
          setFocusId(pluginsRowKey(row.root.id));
          openPlugins(row.root);
        }}
      />
    ) : (
      <Fragment key={row.node.id}>
        <ExplorerNodeRow
          node={row.node}
          label={displayName(row.node, state)}
          role={fileRole(row.node, state)}
          taskStatus={row.node.kind === "file" ? (taskFiles.taskOf(row.node)?.status ?? null) : null}
          depth={row.depth}
          team={row.node.parentId === null ? byRoot.get(row.node.id) : undefined}
          expanded={row.node.kind === "folder" && !isOneItemFolder(row.node, state) ? files.expanded.has(row.node.id) : undefined}
          selected={files.selectedId === row.node.id}
          focusable={currentFocus === row.node.id}
          renaming={files.edit?.mode === "rename" && files.edit.nodeId === row.node.id}
          dropTarget={dropTargetId === row.node.id}
          menuOpen={menuNodeId === row.node.id}
          repo={repos.mountOf(row.node)}
          repoBranch={repos.mountOf(row.node) ? (viewedRef(files.tabs.active, repos.mountOf(row.node)!) ?? null) : null}
          presence={
            // Who else has the file open (the live view, features/live).
            row.node.kind === "file" || isDesignNode(row.node, state) ? (
              <NodeFaces nodeId={row.node.id} edgeClassName="border-(--row)" />
            ) : null
          }
          trailing={
            agents.nodes.has(row.node.id) ? (
              <TreeAgentWorking />
            ) : syncing.busyNodes.has(row.node.id) || busyFolders.has(row.node.id) ? (
              <TreeSyncing />
            ) : sharedPeople.get(row.node.id)?.length ? (
              <TreeShared people={sharedPeople.get(row.node.id)!} />
            ) : row.node.parentId === null && !canWrite(row.node.id) ? (
              <TreeReadOnly />
            ) : fileRole(row.node, state) === "project" ? (
              <ProjectProgress progress={progressOf(row.node.parentId)} />
            ) : fileRole(row.node, state) === "projectFolder" && !files.expanded.has(row.node.id) ? (
              <ProjectProgress progress={progressOf(row.node.id)} />
            ) : null
          }
          onActivate={() => activate(row.node)}
          onKeep={() => store.keepTab(row.node.id)}
          onToggle={() => store.setExpanded(row.node.id, !files.expanded.has(row.node.id))}
          onRename={async (name) => {
            store.startEdit(null);
            // A project.md row is the project: renaming it renames the project's folder.
            if (fileRole(row.node, state) === "project" && row.node.parentId) await actions.rename(row.node.parentId, name);
            else await actions.rename(row.node.id, name);
          }}
          onCancelRename={() => store.startEdit(null)}
          onNamed={() => goOnFrom(row.node.id)}
          onDragOver={(event) => onRowDragOver(event, row.node)}
          onDrop={(event) => onRowDrop(event, row.node)}
          onDragEnd={endDrag}
          downloadLinks={downloadLinks}
        />
        {/* An open repo folder lists the repo's files at its branch (W114a, features/github). */}
        {repos.mountOf(row.node) && files.expanded.has(row.node.id) ? (
          <RepoTreeRows mount={repos.mountOf(row.node)!} depth={row.depth + 1} refName={viewedRef(files.tabs.active, repos.mountOf(row.node)!)} />
        ) : null}
      </Fragment>
    );

  if (scope === "private" && state.loaded && !home) return null;
  return (
    <>
      <div
        className="px-2"
        onDragOver={(event) => {
          if (dragKind(event) !== "files") return;
          answerDrag(event, "copy", ground !== null);
          setDropTargetId(ground?.id ?? null);
        }}
        onDragLeave={(event) => {
          if (!event.currentTarget.contains(event.relatedTarget as Node | null)) endDrag();
        }}
        onDrop={(event) => {
          endDrag();
          if (!ground || event.dataTransfer.files.length === 0) return;
          event.preventDefault();
          void actions.upload(ground.id, Array.from(event.dataTransfer.files));
        }}
      >
        {scope === "teams" && teams.isLoadingError && state.loaded ? <PanelError what="everything about the team folders" onRetry={() => void teams.refetch()} /> : null}
        {loading ? (
          scope === "teams" ? (
            <TeamBoxesLoading label="Loading files" />
          ) : null
        ) : sync.status === "error" && !state.loaded ? (
          scope === "teams" ? (
            <PanelError what="the files" onRetry={() => session?.sync.reconnectNow()} />
          ) : null
        ) : scope === "teams" && roots.length === 0 ? (
          <PanelNote>No team folders yet</PanelNote>
        ) : (
          <ContextMenu
            onOpenChange={(open) => {
              if (!open) setMenuNodeId(null);
            }}
          >
            <ContextMenuTrigger
              render={
                <Tree
                  ref={treeRef}
                  aria-label={scope === "private" ? "Private" : "Team Folders"}
                  // Private has no box: its icons stand under those in the boxes, on the panel's own ground.
                  className={scope === "private" ? "[--row-rest:var(--sidebar)] [--tree-start:7px]" : "gap-1"}
                  onFocus={onTreeFocus}
                  onKeyDown={onTreeKeyDown}
                  onContextMenu={(event) => setMenuNodeId(nodeIdAt(event.target as HTMLElement) ?? (scope === "private" ? (home?.id ?? null) : null))}
                />
              }
            >
              {/* Private opens with From chats first in it (contracts/product-api.md, "From chats"). */}
              {scope === "private" && home ? <FromChatsRows workspaceId={workspace.id} depth={0} focusable={currentFocus === null} /> : null}
              {groups.map(({ root, rows }) =>
                root ? (
                  <TeamRowsBox
                    key={root.id}
                    rootId={root.id}
                    team={byRoot.get(root.id)}
                    selected={rows.length === 1 && files.selectedId === root.id && dropTargetId !== root.id}
                    onDragOver={(event) => onRowDragOver(event, root)}
                    onDrop={(event) => onRowDrop(event, root)}
                  >
                    {rows.map(drawRow)}
                  </TeamRowsBox>
                ) : (
                  rows.map(drawRow)
                ),
              )}
            </ContextMenuTrigger>
            <ContextMenuContent className="w-56">
              <ExplorerMenu
                node={menuNode}
                repo={repos.mountOf(menuNode)}
                writable={writable(menuNode?.id ?? home?.id ?? null)}
                favorite={favoriteOfMenu}
                onOpen={(node) => actions.open(node.id)}
                onOpenInDesign={openInDesign}
                onNewPage={(node) => void newPage(node?.id ?? null)}
                onNewFile={(node) => startCreate("file", node?.id ?? null)}
                onNewFolder={(node) => startCreate("folder", node?.id ?? null)}
                onUpload={(node) => startUpload(node?.id ?? null)}
                onRename={startRename}
                onHistory={(node) => {
                  actions.open(node.id);
                  store.openHistory(node.id);
                }}
                onDownload={(node) => void actions.download(node.id)}
                onCopyLink={(node) => {
                  void navigator.clipboard
                    .writeText(fileLink(workspace.slug, node))
                    .then(() => toast.success("Link copied"))
                    .catch(() => toast.error("Couldn't copy the link"));
                }}
                onDelete={askToRemove}
                onChangeIcon={(node) => setIconFolder({ id: node.id, name: displayName(node, state) })}
                onNewProject={(node) => tasksUi.openCreateProject({ teamId: byRoot.get(node.rootId)?.id })}
                onOpenTeamPage={menuTeam ? () => void navigate(at.teamspace(menuTeam)) : undefined}
                onShare={myFilesRootId ? (node) => (node.rootId === myFilesRootId && node.id !== myFilesRootId ? () => setSharing(node) : null) : undefined}
              />
            </ContextMenuContent>
          </ContextMenu>
        )}
      </div>

      <ShareItemDialog node={sharing} open={sharing !== null} onOpenChange={(open) => !open && setSharing(null)} />

      <input
        ref={uploadInput}
        type="file"
        multiple
        hidden
        onChange={(event) => {
          const chosen = Array.from(event.target.files ?? []);
          event.target.value = "";
          const target = uploadTarget.current ?? home?.id;
          if (target && chosen.length > 0) void actions.upload(target, chosen);
        }}
      />

      <FolderIconDialog folder={iconFolder} onClose={() => setIconFolder(null)} />
      <AlertDialog open={confirmMove !== null} onOpenChange={(open) => !open && setConfirmMove(null)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Move “{confirmMove?.name}” into {confirmMove?.team}?</AlertDialogTitle>
            <AlertDialogDescription>
              This ends sharing with {confirmMove?.people === 1 ? "1 person" : `${confirmMove?.people ?? 0} people`}. They'll get access only if they're in {confirmMove?.team}.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <AlertDialogAction
              onClick={() => {
                const move = confirmMove;
                setConfirmMove(null);
                if (move) void actions.move(move.nodeId, move.folderId);
              }}
            >
              Move
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
      <TakeOutDialog mount={takingOut} onClose={() => setTakingOut(null)} />
      <DeleteDialog
        node={confirmDelete}
        label={confirmDelete ? displayName(confirmDelete, state) : ""}
        teamName={confirmDelete && !isPrivateRootId(confirmDelete.rootId) ? (byRoot.get(confirmDelete.rootId)?.name ?? getNode(state, confirmDelete.rootId)?.name ?? "") : null}
        onClose={() => setConfirmDelete(null)}
        onDelete={async (node) => {
          const ok = await actions.remove(node.id);
          if (ok) setConfirmDelete(null);
        }}
      />
    </>
  );
}

/** The Plugins row's key in the roving focus: it is no node. */
const pluginsRowKey = (rootId: string) => `plugins:${rootId}`;

/**
 * A teamspace's Plugins row (contracts/side-panel.md): the one row in a teamspace that is no file,
 * a link to the teamspace's page at its plugins. No chevron, set a little apart from the files.
 */
function PluginsRow({ rowKey, depth, focusable, onOpen }: { rowKey: string; depth: number; focusable: boolean; onOpen: () => void }) {
  return (
    <TreeRow
      data-row-key={rowKey}
      tabIndex={focusable ? 0 : -1}
      depth={depth}
      className="mt-1"
      icon={<ColorIcon name={ROLE_DRAWINGS.plugins} />}
      onClick={onOpen}
    >
      Plugins
    </TreeRow>
  );
}

function ExplorerNodeRow({
  node,
  label,
  role,
  taskStatus,
  depth,
  team,
  expanded,
  selected,
  focusable,
  renaming,
  dropTarget,
  menuOpen,
  repo,
  repoBranch,
  trailing,
  presence,
  onActivate,
  onKeep,
  onToggle,
  onRename,
  onCancelRename,
  onNamed,
  onDragOver,
  onDrop,
  onDragEnd,
  downloadLinks,
}: {
  node: TreeNode;
  /** The name shown (./display-name): a file's whole name, a project.md as its project. */
  label: string;
  role: ReturnType<typeof fileRole>;
  taskStatus: TaskStatus | null;
  depth: number;
  team: Parameters<typeof TeamFolderSquare>[0]["team"];
  expanded: boolean | undefined;
  selected: boolean;
  focusable: boolean;
  renaming: boolean;
  dropTarget: boolean;
  /** The row's menu is open: the row stays lit while the pointer is in the menu. */
  menuOpen: boolean;
  /** The GitHub repo mounted at this folder (features/github): its mark, branch and pull requests. */
  repo?: RepoMount | null;
  /** The branch its open code tab shows, else its default. */
  repoBranch?: string | null;
  trailing: ReactNode;
  /** Who else has the file open (the live view). */
  presence?: ReactNode;
  onActivate: () => void;
  /** Double-click: the file's tab sticks (no longer the preview). */
  onKeep: () => void;
  onToggle: () => void;
  onRename: (name: string) => Promise<void>;
  onCancelRename: () => void;
  /** Its name was typed, and ↵ or Esc ended that. */
  onNamed: () => void;
  onDragOver: (event: DragEvent) => void;
  onDrop: (event: DragEvent) => void;
  onDragEnd: () => void;
  /** Null where a file can't be dragged out of the browser. */
  downloadLinks: DownloadLinks | null;
}) {
  const isRoot = node.parentId === null;
  // A file's download link is asked for while the pointer rests on it, so a drag has one ready.
  const draggableOut = node.kind === "file" && downloadLinks !== null;
  const hoverTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const prepareDragOut = () => {
    if (draggableOut) downloadLinks.prefetch(node.id, node.version);
  };
  const stopHover = () => {
    if (hoverTimer.current) clearTimeout(hoverTimer.current);
    hoverTimer.current = null;
  };
  useEffect(() => stopHover, []);
  const icon = repo ? (
    <RepoFolderIcon />
  ) : isRoot && isMyFilesRoot(node) ? (
    <MyFilesSquare />
  ) : isRoot ? (
    <TeamFolderSquare team={team ?? { color: "indigo" }} size={16} />
  ) : node.kind === "folder" && role === "folder" ? (
    <ItemIcon nodeId={node.id} fallback={<FolderIcon />} />
  ) : (
    <ItemIcon nodeId={iconNodeId(node, role)} fallback={<NodeIcon nodeId={node.id} name={node.name} mediaType={node.mediaType} role={role} status={taskStatus} />} />
  );
  // A project.md row renames its project.
  const rename = role === "project" ? { value: label, suffix: null } : renameParts(node.name);

  return (
    <TreeRow
      data-node-id={node.id}
      data-row-key={node.id}
      data-box-head={isRoot ? "" : undefined}
      data-menu-open={menuOpen ? "" : undefined}
      // A hidden file (a dot name), shown from the side panel's ···: dimmed.
      className={isHiddenName(node.name) ? HIDDEN_ROW : undefined}
      tabIndex={focusable ? 0 : -1}
      depth={depth}
      expanded={expanded}
      selected={selected}
      strong={isRoot}
      dropTarget={dropTarget}
      icon={icon}
      trailing={trailing}
      // The ··· lies over the trailing signal on hover, taking no room.
      actions={renaming ? null : <RowMoreButton />}
      presence={presence}
      title={isRoot && isMyFilesRoot(node) ? `${label} · only you` : label}
      draggable={!isRoot && !renaming}
      onToggle={onToggle}
      onClick={onActivate}
      // A double click makes the file's preview tab stick.
      onDoubleClick={onKeep}
      onPointerEnter={
        draggableOut
          ? () => {
              stopHover();
              hoverTimer.current = setTimeout(prepareDragOut, HOVER_DELAY_MS);
            }
          : undefined
      }
      onPointerLeave={draggableOut ? stopHover : undefined}
      onPointerDown={draggableOut ? prepareDragOut : undefined}
      onDragStart={(event) => {
        event.dataTransfer.setData(NODE_DRAG_TYPE, node.id);
        // Dropped inside Otterflo it moves; dropped on the computer it's copied there and stays here.
        const link = draggableOut ? downloadLinks.ready(node.id, node.version) : null;
        if (link) {
          event.dataTransfer.setData(DOWNLOAD_URL_TYPE, downloadUrlValue(link, pageDownloadsBase()));
          event.dataTransfer.effectAllowed = "copyMove";
        } else {
          event.dataTransfer.effectAllowed = "move";
        }
      }}
      onDragOver={onDragOver}
      onDrop={onDrop}
      onDragEnd={onDragEnd}
    >
      {renaming ? (
        <NameField
          initial={rename.value}
          suffix={rename.suffix}
          label="New name"
          onCommit={(typed) => {
            const name = rename.suffix ? renamedName(node.name, typed) : typed;
            return name ? onRename(name) : Promise.resolve(onCancelRename());
          }}
          onCancel={onCancelRename}
          onSettled={onNamed}
        />
      ) : (
        <>
          <span {...CUT} className="truncate">
            {label}
          </span>
          {repo && repoBranch && repoBranch !== repo.defaultBranch ? <RepoBadge branch={taskIdFromBranch(repoBranch) ?? repoBranch} /> : null}
        </>
      )}
    </TreeRow>
  );
}

/** A row's ··· on hover: the row's menu, the one a right click opens (Add to Favorites and the rest). The keyboard has the menu key for it. */
function RowMoreButton() {
  return (
    <RowButton
      label="More"
      tabIndex={-1}
      onClick={(event) => {
        event.stopPropagation();
        openRowMenu(event.currentTarget);
      }}
      onPointerDown={(event) => event.stopPropagation()}
    />
  );
}

/**
 * The Projects label's ···: the Projects folder's menu (the one a right click on the label opens).
 * Tab reaches it, though arrow keys pass the label by. On the label's hairline, so it has the ground
 * of what is around it.
 */
function LabelMoreButton({ label }: { label: string }) {
  return (
    <span className="flex bg-(--team-box,var(--sidebar)) pl-1">
      <RowButton
        label={`${label} options`}
        onClick={(event) => {
          event.stopPropagation();
          openRowMenu(event.currentTarget);
        }}
      />
    </span>
  );
}

/**
 * Naming in place: Enter or leaving the field saves, Esc cancels. The name before the extension
 * starts selected. An ending that stays (`suffix`, an old design's) stands after the field, small and gray.
 */
function NameField({
  initial,
  suffix = null,
  label,
  onCommit,
  onCancel,
  onSettled,
}: {
  initial: string;
  suffix?: string | null;
  label: string;
  onCommit: (name: string) => Promise<void> | void;
  onCancel: () => void;
  /** After either, when it was a key and not a click elsewhere. */
  onSettled: () => void;
}) {
  const done = useRef(false);
  const finish = (value: string | null, byKey = false) => {
    if (done.current) return;
    done.current = true;
    if (value === null) onCancel();
    else void onCommit(value.trim());
    if (byKey) onSettled();
  };
  const input = (
    <TreeRowInput
      aria-label={label}
      defaultValue={initial}
      autoFocus
      className={suffix ? "ml-0 h-full flex-1 rounded-[3px] border-0 bg-transparent pr-0" : undefined}
      onClick={(event) => event.stopPropagation()}
      onFocus={(event) => {
        const dot = suffix ? -1 : initial.lastIndexOf(".");
        event.currentTarget.setSelectionRange(0, dot > 0 ? dot : initial.length);
      }}
      onKeyDown={(event) => {
        event.stopPropagation();
        if (composing(event.nativeEvent)) return;
        if (event.key === "Enter") {
          event.preventDefault();
          finish(event.currentTarget.value, true);
        } else if (event.key === "Escape") {
          event.preventDefault();
          finish(null, true);
        }
      }}
      onBlur={(event) => finish(event.currentTarget.value === "" ? null : event.currentTarget.value)}
    />
  );
  if (!suffix) return input;
  return (
    <span className="-ml-1 flex h-5 w-full min-w-0 items-center rounded-[4px] border border-border-focus bg-field pr-1.5">
      {input}
      <span aria-hidden className="shrink-0 pl-1 text-2xs text-muted-foreground">
        {suffix.toLowerCase()}
      </span>
    </span>
  );
}

/** A project.md row's progress: done of all but canceled (W74's "8/14"). */
function ProjectProgress({ progress }: { progress: { done: number; total: number } | undefined }) {
  if (!progress || progress.total === 0) return null;
  return (
    <span className="shrink-0 text-xs text-muted-foreground tabular-nums">
      {progress.done}/{progress.total}
    </span>
  );
}

function ExplorerMenu({
  node,
  repo,
  writable,
  favorite,
  onOpen,
  onOpenInDesign,
  onNewPage,
  onNewFile,
  onNewFolder,
  onUpload,
  onRename,
  onHistory,
  onDownload,
  onCopyLink,
  onDelete,
  onShare,
  onChangeIcon,
  onNewProject,
  onOpenTeamPage,
}: {
  node: TreeNode | null;
  /** The GitHub repo mounted at this folder. */
  repo: RepoMount | null;
  writable: boolean;
  /** "Add to Favorites" or "Remove from Favorites"; null where nothing is starred (team folders). */
  favorite: { starred: boolean; toggle: (starred: boolean) => void } | null;
  /** Share with people: for an item of the person's own Private only (null elsewhere). */
  onShare?: (node: TreeNode) => (() => void) | null;
  onOpen: (node: TreeNode) => void;
  onOpenInDesign: (node: TreeNode) => void;
  onNewPage: (node: TreeNode | null) => void;
  onNewFile: (node: TreeNode | null) => void;
  onNewFolder: (node: TreeNode | null) => void;
  onUpload: (node: TreeNode | null) => void;
  onRename: (node: TreeNode) => void;
  onHistory: (node: TreeNode) => void;
  onDownload: (node: TreeNode) => void;
  onCopyLink: (node: TreeNode) => void;
  onDelete: (node: TreeNode) => void;
  /** A plain folder's icon (files, designs and projects change theirs in their header). */
  onChangeIcon?: (node: TreeNode) => void;
  /** New project, in a teamspace's Projects folder (its label's ··· and its row). */
  onNewProject?: (node: TreeNode) => void;
  /** The team's page, in a team folder's own menu. */
  onOpenTeamPage?: () => void;
}) {
  // A design opens like a file, here, or full width in Design; its files are downloaded and dated one by one, inside it.
  const state = useTreeState();
  const design = isDesignNode(node, state);
  if (node && repo) {
    return (
      <RepoRowItems mount={repo} onOpen={() => onOpen(node)} onCopyLink={() => onCopyLink(node)} onTakeOut={() => onDelete(node)}>
        <FavoriteMenuItem favorite={favorite} />
      </RepoRowItems>
    );
  }
  if (node && (node.kind === "file" || design)) {
    return (
      <>
        <DropdownMenuItem onClick={() => onOpen(node)}>
          <HugeiconsIcon icon={ArrowUpRight01Icon} strokeWidth={1.5} />
          Open
          <DropdownMenuShortcut>↵</DropdownMenuShortcut>
        </DropdownMenuItem>
        {design ? (
          <DropdownMenuItem onClick={() => onOpenInDesign(node)}>
            <HugeiconsIcon icon={PaintBoardIcon} strokeWidth={1.5} />
            Open in Designs
            <DropdownMenuShortcut>⌘↵</DropdownMenuShortcut>
          </DropdownMenuItem>
        ) : null}
        {design ? null : (
          <DropdownMenuItem onClick={() => onDownload(node)}>
            <HugeiconsIcon icon={Download04Icon} strokeWidth={1.5} />
            Download
          </DropdownMenuItem>
        )}
        <DropdownMenuItem onClick={() => onCopyLink(node)}>
          <HugeiconsIcon icon={Link01Icon} strokeWidth={1.5} />
          Copy link
        </DropdownMenuItem>
        <FavoriteMenuItem favorite={favorite} />
        <ShareMenuItem share={node ? (onShare?.(node) ?? null) : null} />
        <DropdownMenuSeparator />
        <DropdownMenuItem disabled={!writable} onClick={() => onRename(node)}>
          <HugeiconsIcon icon={PencilEdit02Icon} strokeWidth={1.5} />
          Rename
          <DropdownMenuShortcut>F2</DropdownMenuShortcut>
        </DropdownMenuItem>
        {design ? null : (
          <DropdownMenuItem onClick={() => onHistory(node)}>
            <HugeiconsIcon icon={HistoryIcon} strokeWidth={1.5} />
            Version history
          </DropdownMenuItem>
        )}
        <DropdownMenuSeparator />
        <DropdownMenuItem variant="destructive" disabled={!writable} onClick={() => onDelete(node)}>
          <HugeiconsIcon icon={Delete02Icon} strokeWidth={1.5} />
          Delete
          <DropdownMenuShortcut>⌫</DropdownMenuShortcut>
        </DropdownMenuItem>
      </>
    );
  }
  const isRoot = node?.parentId === null;
  // A teamspace's Projects folder: New project first; it isn't renamed, deleted or given an icon.
  const projectsFolder = node && node.kind === "folder" && isProjectsFolderPath(currentPath(node, state)) ? node : null;
  return (
    <>
      {onOpenTeamPage ? (
        <>
          <DropdownMenuItem onClick={onOpenTeamPage}>
            <HugeiconsIcon icon={ArrowUpRight01Icon} strokeWidth={1.5} />
            Open team page
          </DropdownMenuItem>
          <DropdownMenuSeparator />
        </>
      ) : null}
      {projectsFolder && onNewProject ? (
        <>
          <DropdownMenuItem disabled={!writable} onClick={() => onNewProject(projectsFolder)}>
            <HugeiconsIcon icon={FolderCheckIcon} strokeWidth={1.5} />
            New project
          </DropdownMenuItem>
          <DropdownMenuSeparator />
        </>
      ) : null}
      <DropdownMenuItem disabled={!writable} onClick={() => onNewPage(node)}>
        <HugeiconsIcon icon={File02Icon} strokeWidth={1.5} />
        New page
      </DropdownMenuItem>
      <DropdownMenuItem disabled={!writable} onClick={() => onNewFile(node)}>
        <HugeiconsIcon icon={FileAddIcon} strokeWidth={1.5} />
        New file
      </DropdownMenuItem>
      <DropdownMenuItem disabled={!writable} onClick={() => onNewFolder(node)}>
        <HugeiconsIcon icon={FolderAddIcon} strokeWidth={1.5} />
        New folder
      </DropdownMenuItem>
      <DropdownMenuItem disabled={!writable} onClick={() => onUpload(node)}>
        <HugeiconsIcon icon={Upload01Icon} strokeWidth={1.5} />
        Upload files
      </DropdownMenuItem>
      {node && !isRoot && !projectsFolder ? (
        <>
          <ShareMenuItem share={onShare?.(node) ?? null} />
          <DropdownMenuSeparator />
          <FavoriteMenuItem favorite={favorite} />
          {onChangeIcon ? (
            <DropdownMenuItem disabled={!writable} onClick={() => onChangeIcon(node)}>
              <HugeiconsIcon icon={SmileIcon} strokeWidth={1.5} />
              Change icon…
            </DropdownMenuItem>
          ) : null}
          <DropdownMenuItem disabled={!writable} onClick={() => onRename(node)}>
            <HugeiconsIcon icon={PencilEdit02Icon} strokeWidth={1.5} />
            Rename
            <DropdownMenuShortcut>F2</DropdownMenuShortcut>
          </DropdownMenuItem>
          <DropdownMenuSeparator />
          <DropdownMenuItem variant="destructive" disabled={!writable} onClick={() => onDelete(node)}>
            <HugeiconsIcon icon={Delete02Icon} strokeWidth={1.5} />
            Delete
            <DropdownMenuShortcut>⌫</DropdownMenuShortcut>
          </DropdownMenuItem>
        </>
      ) : null}
    </>
  );
}

function FavoriteMenuItem({ favorite }: { favorite: { starred: boolean; toggle: (starred: boolean) => void } | null }) {
  if (!favorite) return null;
  return (
    <DropdownMenuItem onClick={() => favorite.toggle(favorite.starred)}>
      <HugeiconsIcon icon={favorite.starred ? StarOffIcon : StarIcon} strokeWidth={1.5} />
      {favorite.starred ? "Remove from Favorites" : "Add to Favorites"}
    </DropdownMenuItem>
  );
}

/** "Share…": an item of the person's own Private, with people (contracts/person-shares.md). */
function ShareMenuItem({ share }: { share: (() => void) | null }) {
  if (!share) return null;
  return (
    <DropdownMenuItem onClick={share}>
      <HugeiconsIcon icon={UserMultipleIcon} strokeWidth={1.5} />
      Share…
    </DropdownMenuItem>
  );
}
