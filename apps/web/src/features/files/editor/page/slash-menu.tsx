import { Extension, type Editor, type Range } from "@tiptap/core";
import { PluginKey } from "@tiptap/pm/state";
import { Suggestion } from "@tiptap/suggestion";
import { Fragment, useEffect } from "react";
import { HugeiconsIcon, Search01Icon, Upload01Icon } from "@otterflo/ui/lib/icons";
import { cn } from "@otterflo/ui/lib/utils";
import { matchText, rankByMatch } from "@/shell/commands";
import type { TreeNode } from "@/lib/tree/tree-state";
import { FileIcon } from "../../file-icon";
import { filterBlocks, insertBlock, type BlockKind } from "./blocks";
import { FloatingList, Matched } from "./floating-list";
import { MenuStore, useMenu } from "./menu-store";
import { encodePath, relativePath } from "./paths";

/*
 * The "/" menu (W65): the thirteen blocks with icons, hints and their Markdown chips, filtered by
 * what's typed after the "/". ↑ ↓ move, ↵ picks, Esc closes. "Image" lists the images in the
 * page's folder and inserts the one picked as a relative path.
 */

export type SlashItem =
  | { kind: "block"; block: BlockKind }
  | { kind: "image"; node: TreeNode; path: string }
  /** Upload an image into the page's folder and insert it. */
  | { kind: "upload" }
  | { kind: "empty"; label: string };

export interface SlashSource {
  /** Images in the page's folder, with their tree paths. */
  images: () => Array<{ node: TreeNode; path: string }>;
  /** The page's own path, for relative image paths. */
  filePath: () => string;
  /** Asks for an image file and uploads it beside the page; null when none was picked or it failed. */
  upload?: () => Promise<{ node: TreeNode; path: string } | null>;
}

export const slashKey = new PluginKey("pageSlash");

export class SlashMenu extends MenuStore<SlashItem> {
  /** Set while the menu lists images (after "Image" was picked). */
  imagesMode = false;
  /** How much of the query was typed before "Image" was picked; the rest filters images. */
  #imagesFrom = 0;

  constructor(private readonly source: SlashSource) {
    super();
  }

  items(query: string): SlashItem[] {
    if (this.imagesMode) {
      const images = this.source.images();
      query = query.slice(this.#imagesFrom);
      const matched = query.trim() ? rankByMatch(images, query, (image) => image.node.name).map(({ item }) => item) : images;
      const upload: SlashItem[] = this.source.upload ? [{ kind: "upload" }] : [];
      if (matched.length) return [...upload, ...matched.map((image): SlashItem => ({ kind: "image", ...image }))];
      return [...upload, { kind: "empty", label: images.length ? `No images match “${query}”` : "No images in this folder" }];
    }
    const blocks = filterBlocks(query);
    return blocks.length ? blocks.map((block) => ({ kind: "block", block })) : [{ kind: "empty", label: `No blocks match “${query}”` }];
  }

  /** Picking "Image" switches to the folder's images instead of closing. */
  override pick(item: SlashItem | undefined = this.getSnapshot().items[this.getSnapshot().index]) {
    if (!item || item.kind === "empty") return;
    if (item.kind === "block" && item.block.id === "image") {
      this.imagesMode = true;
      // The typed "Image" goes: what's typed next filters the images; the "/" stays as the trigger.
      const trigger = this.trigger;
      const typed = trigger ? trigger.range.to - trigger.range.from - 1 : 0;
      this.#imagesFrom = trigger && typed > 0 ? 0 : this.getSnapshot().query.length;
      this.replaceItems(this.items(trigger && typed > 0 ? "" : this.getSnapshot().query));
      if (trigger && typed > 0) trigger.editor.chain().deleteRange({ from: trigger.range.from + 1, to: trigger.range.to }).run();
      return;
    }
    super.pick(item);
  }

  /** The part of the query that filters images. */
  imageQuery(query: string): string {
    return query.slice(this.#imagesFrom);
  }

  override hide() {
    this.imagesMode = false;
    super.hide();
  }

  run(editor: Editor, range: Range, item: SlashItem) {
    if (item.kind === "block") {
      insertBlock(editor, range, item.block.id);
    } else if (item.kind === "upload") {
      editor.chain().focus().deleteRange(range).run();
      void this.source.upload?.().then((uploaded) => {
        if (!uploaded || editor.isDestroyed) return;
        const alt = uploaded.node.name.replace(/\.[^.]+$/, "");
        const src = encodePath(relativePath(this.source.filePath(), uploaded.path));
        editor.chain().focus().insertContent({ type: "image", attrs: { src, alt } }).run();
      });
    } else if (item.kind === "image") {
      const alt = item.node.name.replace(/\.[^.]+$/, "");
      const src = encodePath(relativePath(this.source.filePath(), item.path));
      editor.chain().focus().deleteRange(range).insertContent({ type: "image", attrs: { src, alt } }).run();
    }
  }
}

/** The "/" trigger, as an editor extension driving `menu`. */
export function slashExtension(menu: SlashMenu) {
  return Extension.create({
    name: "pageSlash",
    addProseMirrorPlugins() {
      return [
        Suggestion<SlashItem, SlashItem>({
          editor: this.editor,
          pluginKey: slashKey,
          char: "/",
          allow: ({ editor }) => editor.isEditable && !editor.isActive("codeBlock"),
          items: ({ query }) => menu.items(query),
          command: ({ editor, range, props }) => menu.run(editor, range, props),
          render: menu.render(),
        }),
      ];
    },
  });
}

export function SlashMenuList({ menu }: { menu: SlashMenu }) {
  const state = useMenu(menu);
  useEffect(() => {
    document.getElementById(`page-slash-${state.index}`)?.scrollIntoView({ block: "nearest" });
  }, [state.index, state.open]);
  if (!state.open) return null;
  const images = menu.imagesMode;
  return (
    <FloatingList rect={state.rect} label={images ? "Images in this folder" : "Blocks"}>
      <div className="flex h-7.5 shrink-0 items-center gap-1.75 rounded-sm bg-muted pr-1.5 pl-2">
        <HugeiconsIcon icon={Search01Icon} strokeWidth={1.75} className="size-3.5 shrink-0 text-muted-foreground" aria-hidden />
        <span className={cn("min-w-0 flex-1 truncate text-sm", state.query ? "text-foreground" : "text-muted-foreground")}>
          {(images ? menu.imageQuery(state.query) : state.query) || (images ? "Filter images" : "Filter blocks")}
        </span>
        <kbd className="flex h-4 items-center rounded-[4px] bg-background px-1 text-2xs font-medium text-muted-foreground">Esc</kbd>
      </div>
      {state.items.map((item, index) => {
        const active = index === state.index;
        const previous = state.items[index - 1];
        const divider = item.kind === "block" && previous?.kind === "block" && previous.block.group !== item.block.group;
        return (
          <Fragment key={item.kind === "block" ? item.block.id : item.kind === "image" ? item.node.id : item.kind}>
            {divider ? <div role="separator" className="-mx-1 my-1 h-px shrink-0 bg-border" /> : null}
            {item.kind === "empty" ? (
              <div className="px-2 py-1.5 text-sm text-muted-foreground">{item.label}</div>
            ) : (
              <div
                id={`page-slash-${index}`}
                role="option"
                aria-selected={active}
                onMouseMove={() => menu.highlight(index)}
                onClick={() => menu.pick(item)}
                className={cn(
                  "flex h-7.5 shrink-0 cursor-default items-center gap-2 rounded-sm pr-1.5 pl-1",
                  index === 0 && "mt-1",
                  active && "bg-accent",
                )}
              >
                {item.kind === "block" ? (
                  <>
                    <span
                      className={cn(
                        "flex size-5.5 shrink-0 items-center justify-center rounded-[5px] border border-border",
                        active && "bg-background",
                      )}
                    >
                      <HugeiconsIcon icon={item.block.icon} strokeWidth={1.5} className="size-3.5 text-foreground" aria-hidden />
                    </span>
                    <span className="w-23 shrink-0 truncate text-sm font-medium text-foreground">
                      <Matched text={item.block.label} ranges={matchText(state.query, item.block.label)?.ranges ?? []} />
                    </span>
                    <span className="min-w-0 flex-1 truncate text-xs text-muted-foreground">{item.block.hint}</span>
                    {item.block.chip ? (
                      <kbd
                        className={cn(
                          "flex h-4 shrink-0 items-center rounded-[4px] px-1.25 text-2xs font-medium text-muted-foreground",
                          active ? "bg-background" : "bg-accent",
                        )}
                      >
                        {item.block.chip}
                      </kbd>
                    ) : null}
                  </>
                ) : item.kind === "upload" ? (
                  <>
                    <span className={cn("flex size-5.5 shrink-0 items-center justify-center rounded-[5px] border border-border", active && "bg-background")}>
                      <HugeiconsIcon icon={Upload01Icon} strokeWidth={1.5} className="size-3.5 text-foreground" aria-hidden />
                    </span>
                    <span className="min-w-0 flex-1 truncate text-sm font-medium text-foreground">Upload an image…</span>
                  </>
                ) : (
                  <>
                    <span className="flex size-5.5 shrink-0 items-center justify-center rounded-[5px] border border-border">
                      <FileIcon name={item.node.name} mediaType={item.node.mediaType} className="size-3.5 text-foreground" />
                    </span>
                    <span className="min-w-0 flex-1 truncate text-sm font-medium text-foreground">
                      <Matched text={item.node.name} ranges={matchText(menu.imageQuery(state.query), item.node.name)?.ranges ?? []} />
                    </span>
                  </>
                )}
              </div>
            )}
          </Fragment>
        );
      })}
    </FloatingList>
  );
}
