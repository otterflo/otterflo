import { useNavigate, useRouterState } from "@tanstack/react-router";
import { FileAddIcon, FolderAddIcon, HugeiconsIcon } from "@otterflo/ui/lib/icons";
import { useActiveWorkspace } from "@/lib/api/use-workspace";
import { useTreeState } from "@/lib/storage/workspace-storage";
import { ancestorsOf, getNode, listFiles, shareRoots, type FileEntry } from "@/lib/tree/tree-state";
import { matchText, rankByMatch, type CommandEntry, type CommandSource } from "@/shell/commands";
import { at, onFilesPage } from "@/lib/links";
import { useTaskFiles } from "@/features/tasks/task-files";
import { displayName, fileRole } from "./display-name";
import { filesStore, useFilesState } from "./files-store";
import { NodeIcon } from "./node-icon";
import { useOpenNode } from "./open-node";
import { targetFolderId } from "./tree-ops";

const MAX_FILES = 8;

/** Where a file sits: "Marketing / Launch". */
function folderLabel(entry: FileEntry, state: ReturnType<typeof useTreeState>): string {
  return ancestorsOf(state, entry.node.id)
    .map((ancestor) => ancestor.name)
    .join(" / ");
}

/**
 * Files in the ⌘K palette: names first, then paths. With no query, the open files. ↵ opens the
 * file in the workbench (a design in Design); ⌥↵ opens it in a tab behind the one in view. Names are the ones Files
 * shows (W74): pages without ".md", tasks with their status, a project.md as its project.
 */
export const fileCommands: CommandSource = {
  id: "files",
  order: 10,
  useGroups(query) {
    const state = useTreeState();
    const { workspace } = useActiveWorkspace();
    const files = useFilesState(workspace.id);
    const navigate = useNavigate();
    const pathname = useRouterState({ select: (router) => router.location.pathname });
    const store = filesStore(workspace.id);
    const taskFiles = useTaskFiles();
    const openNode = useOpenNode();
    const nameOf = (item: FileEntry) => displayName(item.node, state);

    const open = (nodeId: string, background: boolean) => {
      if (background && onFilesPage(pathname)) {
        store.openFile(nodeId, { background: true, reveal: ancestorsOf(state, nodeId).map((ancestor) => ancestor.id) });
        return;
      }
      // A file in the workbench; a design (or a file inside one) full width in Design.
      openNode(nodeId);
    };

    const entry = (item: FileEntry, highlight: Array<[number, number]>): CommandEntry => {
      const role = fileRole(item.node, state);
      return {
        id: `file:${item.node.id}`,
        label: nameOf(item),
        highlight,
        icon: (
          <NodeIcon
            name={item.node.name}
            mediaType={item.node.mediaType}
            role={role}
            status={role === "task" ? taskFiles.taskOf(item.node)?.status : null}
          />
        ),
        meta: folderLabel(item, state),
        run: (event) => open(item.node.id, event.altKey),
      };
    };

    const trimmed = query.trim();
    if (!trimmed) {
      const recent = files.tabs.tabs
        .map((id) => getNode(state, id))
        .filter((node) => node?.kind === "file")
        .slice(0, 6)
        .map((node) => entry({ node: node!, path: node!.path }, []));
      return [{ heading: "Open files", entries: recent }];
    }

    const all = listFiles(state);
    const byName = rankByMatch(all, trimmed, nameOf, MAX_FILES);
    const seen = new Set(byName.map(({ item }) => item.node.id));
    const byPath =
      byName.length < MAX_FILES
        ? rankByMatch(
            all.filter((item) => !seen.has(item.node.id)),
            trimmed,
            (item) => item.path,
            MAX_FILES - byName.length,
          )
        : [];
    const entries = [
      ...byName.map(({ item, match }) => entry(item, match.ranges)),
      ...byPath.map(({ item }) => entry(item, matchText(trimmed, nameOf(item))?.ranges ?? [])),
    ];

    const actions: CommandEntry[] = [];
    const target = targetFolderId(state, files.selectedId) ?? shareRoots(state)[0]?.id ?? null;
    if (target) {
      for (const [kind, label, icon] of [
        ["file", "New file", FileAddIcon],
        ["folder", "New folder", FolderAddIcon],
      ] as const) {
        const match = matchText(trimmed, label);
        if (!match) continue;
        actions.push({
          id: `new-${kind}`,
          label,
          highlight: match.ranges,
          icon: <HugeiconsIcon icon={icon} strokeWidth={1.5} />,
          run: () => {
            store.startEdit({ mode: "create", parentId: target, kind });
            if (!onFilesPage(pathname)) void navigate(at.home());
          },
        });
      }
    }
    return [
      { heading: "Files", entries },
      { heading: "Actions", entries: actions },
    ];
  },
};
