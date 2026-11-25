import { Extension, type Editor, type Range } from "@tiptap/core";
import { PluginKey } from "@tiptap/pm/state";
import { Suggestion } from "@tiptap/suggestion";
import { useEffect } from "react";
import { File02Icon, HugeiconsIcon } from "@otterflo/ui/lib/icons";
import { cn } from "@otterflo/ui/lib/utils";
import { matchText, rankByMatch } from "@/shell/commands";
import type { FileEntry, TreeNode } from "@/lib/tree/tree-state";
import { TeamFolderSquare } from "../../file-icon";
import { useTeamsByRoot } from "../../use-teams";
import { FloatingList, Matched } from "./floating-list";
import { MenuStore, useMenu } from "./menu-store";
import { encodePath, relativePath } from "./paths";

/*
 * "@" in a page (W65): files in the workspace, each with its team folder's square and its folder
 * path; picking one writes a relative Markdown link to it, named as the tree names it.
 */

const MAX_FILES = 8;

export interface MentionSource {
  files: () => readonly FileEntry[];
  filePath: () => string;
  /** The page's own file, left out of the list. */
  self: () => string;
  /** A file's name as the tree shows it. */
  displayName: (node: TreeNode) => string;
}

export const mentionKey = new PluginKey("pageMention");

export class MentionMenu extends MenuStore<FileEntry> {
  constructor(readonly source: MentionSource) {
    super();
  }

  items(query: string): FileEntry[] {
    const all = this.source.files().filter((entry) => entry.node.id !== this.source.self());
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

  run(editor: Editor, range: Range, entry: FileEntry) {
    const href = encodePath(relativePath(this.source.filePath(), entry.path));
    const text = this.source.displayName(entry.node);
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
        Suggestion<FileEntry, FileEntry>({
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

export function MentionMenuList({ menu }: { menu: MentionMenu }) {
  const state = useMenu(menu);
  const { byRoot } = useTeamsByRoot();
  useEffect(() => {
    document.getElementById(`page-mention-${state.index}`)?.scrollIntoView({ block: "nearest" });
  }, [state.index, state.open]);
  if (!state.open) return null;
  return (
    <FloatingList rect={state.rect} label="Files">
      <div className="flex h-6.5 shrink-0 items-center gap-1.5 pr-1.5 pl-2">
        <HugeiconsIcon icon={File02Icon} strokeWidth={1.75} className="size-3.25 shrink-0 text-muted-foreground" aria-hidden />
        <span className="flex-1 text-xs font-medium text-muted-foreground">Files</span>
        <span className="text-xs text-muted-foreground">{state.items.length}</span>
      </div>
      {state.items.length === 0 ? (
        <div className="px-2 py-1.5 text-sm text-muted-foreground">
          {state.query ? `No files match “${state.query}”` : "No other files yet"}
        </div>
      ) : (
        state.items.map((entry, index) => {
          const active = index === state.index;
          const name = menu.source.displayName(entry.node);
          return (
            <div
              key={entry.node.id}
              id={`page-mention-${index}`}
              role="option"
              aria-selected={active}
              onMouseMove={() => menu.highlight(index)}
              onClick={() => menu.pick(entry)}
              className={cn("flex h-10 shrink-0 cursor-default items-center gap-2.5 rounded-sm px-2", active && "bg-accent")}
            >
              <TeamFolderSquare team={byRoot.get(entry.node.rootId) ?? { color: "indigo" }} size={20} />
              <span className="flex min-w-0 flex-1 flex-col">
                <span className="truncate text-sm font-medium text-foreground">
                  <Matched text={name} ranges={matchText(state.query, name)?.ranges ?? []} />
                </span>
                <span className="truncate text-xs text-muted-foreground">{folderOf(entry.path)}</span>
              </span>
              {active ? (
                <kbd className="flex h-4 shrink-0 items-center rounded-[4px] bg-background px-1 text-2xs font-medium text-muted-foreground">↵</kbd>
              ) : null}
            </div>
          );
        })
      )}
    </FloatingList>
  );
}
