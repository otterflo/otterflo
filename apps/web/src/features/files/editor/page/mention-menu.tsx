import { Extension, type Editor, type Range } from "@tiptap/core";
import { PluginKey } from "@tiptap/pm/state";
import { Suggestion } from "@tiptap/suggestion";
import { useQuery } from "@tanstack/react-query";
import { Fragment, useEffect, type ReactNode } from "react";
import { TaskStatusIcon } from "@otterflo/ui/components/task-icons";
import { taskStatusLabels } from "@otterflo/ui/lib/tasks";
import { cn } from "@otterflo/ui/lib/utils";
import { useActiveWorkspace } from "@/lib/api/use-workspace";
import { tasksQuery } from "@/features/tasks/queries";
import type { TaskSummary } from "@/features/tasks/types";
import { matchText, rankByMatch } from "@/shell/commands";
import type { FileEntry, TreeNode } from "@/lib/tree/tree-state";
import { FileIcon } from "../../file-icon";
import { FloatingList, Matched } from "./floating-list";
import { MenuStore, useMenu } from "./menu-store";
import { encodePath, relativePath } from "./paths";

/*
 * "@" in a page (W65, and Paper "Tasks · Smart links", L2): the workspace's tasks, each with its
 * status and ID, then its files, each with its folder's path. Picking a file writes a relative
 * Markdown link to it, named as the tree names it; picking a task writes its ID, which the page
 * draws as a link (./smart-link-plugin.ts) and agents read as they do anywhere.
 */

const MAX_TASKS = 4;
const MAX_FILES = 8;

/** A task with an ID: what a page can name. */
export type NamedTask = Pick<TaskSummary, "title" | "status" | "path" | "updatedAt"> & { id: string };

export type MentionEntry = { kind: "task"; task: NamedTask } | { kind: "file"; file: FileEntry };

export interface MentionSource {
  files: () => readonly FileEntry[];
  filePath: () => string;
  /** The page's own file, left out of the list. */
  self: () => string;
  /** A file's name as the tree shows it. */
  displayName: (node: TreeNode) => string;
}

export const mentionKey = new PluginKey("pageMention");

const isOpen = (task: NamedTask) => task.status !== "done" && task.status !== "canceled";

export class MentionMenu extends MenuStore<MentionEntry> {
  #tasks: readonly NamedTask[] = [];

  constructor(readonly source: MentionSource) {
    super();
  }

  /** The workspace's tasks, once they are read: a menu open by then lists them. */
  setTasks(tasks: readonly TaskSummary[]) {
    this.#tasks = tasks.filter((task): task is TaskSummary & { id: string } => task.id !== null);
    const { open, query } = this.getSnapshot();
    if (open) this.replaceItems(this.items(query));
  }

  items(query: string): MentionEntry[] {
    return [
      ...this.#findTasks(query).map((task) => ({ kind: "task" as const, task })),
      ...this.#findFiles(query).map((file) => ({ kind: "file" as const, file })),
    ];
  }

  /** Tasks by title or ID, leaving out the one being written; with nothing typed, the open ones that changed last. */
  #findTasks(query: string): NamedTask[] {
    const self = this.source.filePath();
    const others = this.#tasks.filter((task) => task.path !== self);
    if (!query.trim()) {
      return others.filter(isOpen).sort((a, b) => b.updatedAt.localeCompare(a.updatedAt)).slice(0, MAX_TASKS);
    }
    return rankByMatch(others, query, (task) => `${task.title} ${task.id}`, MAX_TASKS).map(({ item }) => item);
  }

  /** Files by name, then by path. A task's own file is listed as its task. */
  #findFiles(query: string): FileEntry[] {
    const tasks = new Set(this.#tasks.map((task) => task.path));
    const all = this.source.files().filter((entry) => entry.node.id !== this.source.self() && !tasks.has(entry.path));
    if (!query.trim()) return all.slice(0, MAX_FILES);
    const byName = rankByMatch(all, query, (entry) => this.source.displayName(entry.node), MAX_FILES).map(({ item }) => item);
    if (byName.length >= MAX_FILES) return byName;
    const seen = new Set(byName.map((entry) => entry.node.id));
    const byPath = rankByMatch(
      all.filter((entry) => !seen.has(entry.node.id)),
      query,
      (entry) => entry.path,
      MAX_FILES - byName.length,
    ).map(({ item }) => item);
    return [...byName, ...byPath];
  }

  run(editor: Editor, range: Range, entry: MentionEntry) {
    if (entry.kind === "task") {
      editor.chain().focus().deleteRange(range).insertContent([{ type: "text", text: `${entry.task.id} ` }]).run();
      return;
    }
    const href = encodePath(relativePath(this.source.filePath(), entry.file.path));
    const text = this.source.displayName(entry.file.node);
    editor
      .chain()
      .focus()
      .deleteRange(range)
      .insertContent([
        { type: "text", text, marks: [{ type: "link", attrs: { href } }] },
        { type: "text", text: " " },
      ])
      .run();
  }
}

export function mentionExtension(menu: MentionMenu) {
  return Extension.create({
    name: "pageMention",
    addProseMirrorPlugins() {
      return [
        Suggestion<MentionEntry, MentionEntry>({
          editor: this.editor,
          pluginKey: mentionKey,
          char: "@",
          allow: ({ editor }) => editor.isEditable && !editor.isActive("codeBlock") && !editor.isActive("code"),
          items: ({ query }) => menu.items(query),
          command: ({ editor, range, props }) => menu.run(editor, range, props),
          render: menu.render(),
        }),
      ];
    },
  });
}

/** `/Marketing/launch/pricing-page.md` → `/Marketing/launch/`. */
function folderOf(path: string): string {
  return path.slice(0, path.lastIndexOf("/") + 1) || "/";
}

/** A row: the item's icon, its name with the typed part marked, and a line about it. */
function MentionRow({ index, active, icon, name, about, menu, entry, query }: { index: number; active: boolean; icon: ReactNode; name: string; about: string; menu: MentionMenu; entry: MentionEntry; query: string }) {
  return (
    <div
      id={`page-mention-${index}`}
      role="option"
      aria-selected={active}
      onMouseMove={() => menu.highlight(index)}
      onClick={() => menu.pick(entry)}
      className={cn("flex h-10 shrink-0 cursor-default items-center gap-2.5 rounded-sm px-2", active && "bg-accent")}
    >
      <span className="flex shrink-0">{icon}</span>
      <span className="flex min-w-0 flex-1 flex-col">
        <span className="truncate text-sm font-medium text-foreground">
          <Matched text={name} ranges={matchText(query, name)?.ranges ?? []} />
        </span>
        <span className="truncate text-xs text-muted-foreground">{about}</span>
      </span>
      {active ? (
        <kbd className="flex h-4 shrink-0 items-center rounded-[4px] bg-background px-1 text-2xs font-medium text-muted-foreground">↵</kbd>
      ) : null}
    </div>
  );
}

function MentionHeading({ label, count }: { label: string; count: number }) {
  return (
    <div className="flex h-6.5 shrink-0 items-center px-2 text-xs text-muted-foreground">
      <span className="flex-1 font-medium">{label}</span>
      <span>{count}</span>
    </div>
  );
}

export function MentionMenuList({ menu }: { menu: MentionMenu }) {
  const state = useMenu(menu);
  const { workspace } = useActiveWorkspace();
  // Read when the menu first opens, and again when it opens later on; the last list shows meanwhile.
  const tasks = useQuery({ ...tasksQuery(workspace.id, {}), enabled: state.open }).data;
  useEffect(() => {
    if (tasks) menu.setTasks(tasks);
  }, [menu, tasks]);
  useEffect(() => {
    document.getElementById(`page-mention-${state.index}`)?.scrollIntoView({ block: "nearest" });
  }, [state.index, state.open]);
  if (!state.open) return null;

  const named = state.items.filter((entry) => entry.kind === "task").length;
  const files = state.items.length - named;
  return (
    <FloatingList rect={state.rect} label="Tasks and files" className="w-80">
      {state.items.length === 0 ? (
        <div className="px-2 py-1.5 text-sm text-muted-foreground">
          {state.query ? `No tasks or files match “${state.query}”` : "No tasks or other files yet"}
        </div>
      ) : null}
      {state.items.map((entry, index) => {
        const row = { index, active: index === state.index, menu, entry, query: state.query };
        if (entry.kind === "task") {
          const { id, title, status } = entry.task;
          return (
            <Fragment key={id}>
              {index === 0 ? <MentionHeading label="Tasks" count={named} /> : null}
              <MentionRow
                {...row}
                icon={status ? <TaskStatusIcon status={status} className="size-5" /> : <FileIcon name="task.md" className="size-5" />}
                name={title}
                about={status ? `${id} · ${taskStatusLabels[status]}` : id}
              />
            </Fragment>
          );
        }
        const { node, path } = entry.file;
        return (
          <Fragment key={node.id}>
            {index === named ? <MentionHeading label="Files" count={files} /> : null}
            <MentionRow {...row} icon={<FileIcon name={node.name} mediaType={node.mediaType} className="size-5" />} name={menu.source.displayName(node)} about={folderOf(path)} />
          </Fragment>
        );
      })}
    </FloatingList>
  );
}
