import { useNavigate, useRouterState } from "@tanstack/react-router";
import { FileAddIcon, FolderAddIcon, HugeiconsIcon } from "@otterflo/ui/lib/icons";
import { useActiveWorkspace } from "@/lib/api/use-workspace";
import { useTreeState } from "@/lib/storage/workspace-storage";
import { ancestorsOf, getNode, listFiles, shareRoots, type FileEntry } from "@/lib/tree/tree-state";
import { matchText, rankByMatch, type CommandEntry, type CommandSource } from "@/shell/commands";
import { useOpenItem } from "@/shell/use-open-item";
import { at, onFilesPage } from "@/lib/links";
import { useRowFacts } from "@/features/search/use-row-facts";
import { useTaskFiles } from "@/features/tasks/task-files";
import { displayName, fileRole } from "./display-name";
import { filesStore, useFilesState } from "./files-store";
import { NodeIcon } from "./node-icon";
import { targetFolderId } from "./tree-ops";
import { searchItems, type SearchItem } from "./search-items";
import { itemTitleOf } from "./item-titles";
import { ItemIcon, iconNodeId } from "@/features/icons";

const MAX_FILES = 8;

/**
 * Files in the ⌘K palette: names first, then paths. With no query, the open files. ↵ opens the
 * file where it opens from the activity the tab shows (shell/open-item.ts): in Files a tab, a
 * design's editor too; elsewhere a design full width in Design, any other file in Files. ⌥↵ in
 * Files opens it in a tab behind the one in view. Names are the ones Files shows (W74), a
 * project.md as its project.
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
    const opener = useOpenItem();
    const facts = useRowFacts();
    // Files by their titles: a project.md its project, a MEMORY.md "Fernway memory" (./item-titles.ts).
    const nameOf = (item: FileEntry) => itemTitleOf(item.node, state);

    const open = (nodeId: string, background: boolean) => {
      if (background && onFilesPage(pathname)) {
        store.openFile(nodeId, { background: true, reveal: ancestorsOf(state, nodeId).map((ancestor) => ancestor.id) });
        return;
      }
      opener.openNode(nodeId);
    };

    const itemName = (item: SearchItem) => item.name ?? displayName(item.node, state);
    const itemEntry = (item: SearchItem, highlight: Array<[number, number]> | undefined): CommandEntry => {
      const row = item.kind === "file" ? entry({ node: item.node, path: item.path }, highlight ?? []) : wholeEntry(item, highlight ?? []);
      // Its folders matched, not its name: they say why it is in the list.
      return highlight || !row.place?.path ? row : { ...row, place: { ...row.place, name: row.place.path } };
    };
    /** A design, a skill, a project or a memory, by the name the list of items gives it. */
    const wholeEntry = (item: SearchItem, highlight: Array<[number, number]>): CommandEntry => ({
      id: `file:${item.node.id}`,
      label: itemName(item),
      highlight,
      icon: <ItemIcon nodeId={iconNodeId(item.node, item.kind)} fallback={<NodeIcon nodeId={item.node.id} name={item.node.name} mediaType={item.node.mediaType} role={item.kind === "file" ? "file" : item.kind} />} />,
      ...facts.file(item.node),
      opens: { kind: "node", node: { id: item.node.id, name: item.node.name } },
      run: (event) => open(item.node.id, event.altKey),
    });

    const entry = (item: FileEntry, highlight: Array<[number, number]>): CommandEntry => {
      const role = fileRole(item.node, state);
      return {
        id: `file:${item.node.id}`,
        label: nameOf(item),
        highlight,
        icon: <ItemIcon nodeId={iconNodeId(item.node, role)} fallback={<NodeIcon nodeId={item.node.id} name={item.node.name} mediaType={item.node.mediaType} role={role} />} />,
        ...facts.file(item.node),
        opens: { kind: "node", node: { id: item.node.id, name: item.node.name } },
        run: (event) => {
          // A task's file is the task: Tasks shows its page there, Files its file (shell/open-item.ts).
          const task = role === "task" && !event.altKey ? taskFiles.taskOf(item.node) : undefined;
          if (task?.id) opener.open({ kind: "task", id: task.id, title: task.title, file: { id: item.node.id, name: item.node.name } });
          else open(item.node.id, event.altKey);
        },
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

    // Items, not their insides: a design as the design, a project.md as its project (./search-items.ts).
    const all = listFiles(state);
    const byName = rankByMatch(all, trimmed, nameOf, MAX_FILES * 4);
    const seen = new Set(byName.map(({ item }) => item.node.id));
    const byPath = rankByMatch(
      all.filter((item) => !seen.has(item.node.id)),
      trimmed,
      (item) => item.path,
      MAX_FILES * 4,
    );
    const items = searchItems([...byName.map(({ item }) => item), ...byPath.map(({ item }) => item)], state, trimmed).slice(0, MAX_FILES);
    const entries = items.map((item) => itemEntry(item, matchText(trimmed, itemName(item))?.ranges));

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
