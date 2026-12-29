import { Extension, type Editor } from "@tiptap/core";
import { EditorContent, ReactNodeViewRenderer, useEditor } from "@tiptap/react";
import { useEffect, useMemo, useRef, useState, type RefObject } from "react";
import { Button } from "@otterflo/ui/components/button";
import { HugeiconsIcon, PropertyViewIcon } from "@otterflo/ui/lib/icons";
import { cn } from "@otterflo/ui/lib/utils";
import { childrenOf, listFiles, pathOf, type TreeNode } from "@/lib/tree/tree-state";
import { useActiveWorkspace } from "@/lib/api/use-workspace";
import { useTreeState } from "@/lib/storage/workspace-storage";
import { LivePageLayer, liveExtensions } from "@/features/live/page-presence";
import { useMemoryPageActions } from "@/features/memory/page-actions";
import { memoryFileExtension } from "@/features/memory/page-plugins";
import { displayName, fileRole } from "../../display-name";
import { fileKind } from "../../file-kinds";
import { useFileActions } from "../../use-file-actions";
import type { FileBodyProps } from "../file-body";
import { useCursorWhenMade } from "../use-made-cursor";
import { useShownChange } from "../use-shown-change";
import { BlockHandle } from "./block-handle";
import { ChangedBars } from "./changed-bars";
import { carryBlocks, changedBlocks, ChangedBlocks, changedDecorations, changedKey, markedBlocks } from "./changed-blocks";
import { pageExtensions, pageKit } from "./extensions";
import { useKeptSpot, type Spot } from "./kept-spot";
import { createPageMarked, pageContent, PageSync } from "./markdown-model";
import { MentionMenu, MentionMenuList, mentionExtension } from "./mention-menu";
import { CodeBlockView, ImageView, RawBlockView, RawInlineView } from "./node-views";
import { PageContext, type PageContextValue } from "./page-context";
import { LinkRequest, prepareLink, SelectionToolbar } from "./selection-toolbar";
import { SlashMenu, SlashMenuList, slashExtension } from "./slash-menu";
import { smartLinkExtension, SmartLinkStore } from "./smart-link-plugin";
import { SmartLinks } from "./smart-links";
import { ActiveCell, TableControls } from "./table-controls";
import { useOpenLink } from "./use-open-link";
import "./page.css";

/*
 * A Markdown file's page: the file edited in place with Tiptap. ./markdown-model.ts keeps every
 * untouched byte; this file wires the editor to the panel (FileBodyProps), the menus, the handles and
 * the bar beside what changed last.
 *
 * A live page (contracts/live.md, `live`) binds the editor to its room's Yjs document instead:
 * people's carets and selections show, undo is only your own, and the room saves the page.
 */

/**
 * The page's column: 720 of text with room for the block handle and the bar beside the last change in
 * the left margin. Beside a chat it keeps 48 at both sides, and in a narrow pane 32 and 24, so the text
 * has the room; the handle shows only its ⋮⋮ there (block-handle.tsx). The scroll area is the container
 * (`@container/page`).
 */
export const PAGE_SURFACE =
  "relative mx-auto flex w-full max-w-[856px] flex-col pt-[26px] pr-6 pl-8 @min-[600px]/page:px-12 @min-[760px]/page:pr-16 @min-[760px]/page:pl-18";

export interface PageEditorProps extends FileBodyProps {
  /** Shows the raw Markdown (Markdown in the bar's Page | Markdown switch). */
  onOpenSource: () => void;
  /** It stands in the middle of another page, a task's, which keeps the room over and under it. */
  followed?: boolean;
  /** The empty first block's hint, when not a page's "Untitled". */
  placeholderText?: { heading?: string; paragraph?: string };
}

function placeholder({ node, pos }: { node: { type: { name: string }; attrs: Record<string, unknown> }; pos: number }): string {
  if (node.type.name === "heading") return pos === 0 ? "Untitled" : `Heading ${String(node.attrs.level ?? "")}`;
  if (node.type.name === "paragraph") return "Write, or type / for blocks and @ for tasks and files";
  return "";
}

export default function PageEditor(props: PageEditorProps) {
  // A live page's editor belongs to one room document; a new document is a new editor, where the person's place is kept.
  const live = props.live ?? null;
  const spot = useRef<Spot | null>(null);
  return <PageEditorView key={live ? `live:${live.room.node}:${live.snapshot.docKey}` : "versions"} spot={spot} {...props} />;
}

function PageEditorView({
  spot,
  node,
  value,
  onChange,
  onSaveNow,
  editable,
  onOpenSource,
  live = null,
  followed = false,
  placeholderText,
}: PageEditorProps & { spot: RefObject<Spot | null> }) {
  const tree = useTreeState();
  const actions = useFileActions();
  const { workspace } = useActiveWorkspace();
  const memoryPage = useMemoryPageActions(workspace.id);
  // A memory file (contracts/memory.md, "In the editor"): facts as bullets, their comments as
  // chips, a fact taken out forgotten through the API, Past folded. Decided when the page opens.
  const [memoryFile] = useState(() => fileRole(node, tree) === "memory");
  const filePath = pathOf(tree, node.id) ?? node.path;
  const openLink = useOpenLink(filePath);
  const scroller = useRef<HTMLDivElement>(null);
  const surface = useRef<HTMLDivElement>(null);
  const latest = useRef({ onChange, onSaveNow, onOpenSource, filePath, tree, node, actions, memoryPage, placeholderText });
  latest.current = { onChange, onSaveNow, onOpenSource, filePath, tree, node, actions, memoryPage, placeholderText };

  const [sync] = useState(() => new PageSync(pageKit(), value));
  // The room this editor was made for (it never changes for one editor: see PageEditor).
  const [room] = useState(() => live?.room ?? null);
  const [frontMatter, setFrontMatter] = useState(sync.source.frontMatter);
  // The editor changed the file's blocks while loading it: show it, but don't let edits through.
  const [locked, setLocked] = useState(false);

  const menus = useMemo(() => {
    const slash = new SlashMenu({
      filePath: () => latest.current.filePath,
      images: () => {
        const { tree: state, node: file } = latest.current;
        return childrenOf(state, file.parentId ?? null)
          .filter((child) => child.kind === "file" && fileKind(child.name, child.mediaType) === "image")
          .map((child) => ({ node: child, path: pathOf(state, child.id) ?? child.path }));
      },
      // An image picked from the computer goes beside the page, then into it.
      upload: () =>
        new Promise((resolve) => {
          const input = document.createElement("input");
          input.type = "file";
          input.accept = "image/*";
          input.onchange = () => {
            const file = input.files?.[0];
            const { node: page, actions: files } = latest.current;
            if (!file || !page.parentId) return resolve(null);
            void files.upload(page.parentId, [file]).then(
              (created) => {
                const made = created[0];
                resolve(made ? { node: made as unknown as TreeNode, path: made.path } : null);
              },
              () => resolve(null),
            );
          };
          input.click();
        }),
    });
    const mention = new MentionMenu({
      files: () => listFiles(latest.current.tree),
      filePath: () => latest.current.filePath,
      self: () => latest.current.node.id,
      displayName: (file) => displayName(file, latest.current.tree),
    });
    return { slash, mention, links: new LinkRequest(), items: new SmartLinkStore() };
  }, []);

  const editor = useEditor(
    {
      extensions: [
        ...pageExtensions({
          marked: createPageMarked(),
          views: {
            codeBlock: ReactNodeViewRenderer(CodeBlockView),
            rawBlock: ReactNodeViewRenderer(RawBlockView),
            rawInline: ReactNodeViewRenderer(RawInlineView, { as: "span" }),
            image: ReactNodeViewRenderer(ImageView, { as: "span" }),
          },
          placeholder: (props) => {
            const own = latest.current.placeholderText;
            if (own?.heading && props.node.type.name === "heading" && props.pos === 0) return own.heading;
            if (own?.paragraph && props.node.type.name === "paragraph") return own.paragraph;
            return placeholder(props);
          },
          collaboration: room !== null,
        }),
        ...(room ? liveExtensions(room) : []),
        ...(memoryFile ? [memoryFileExtension({ onForget: (facts) => void latest.current.memoryPage.forget(facts, () => latest.current.onSaveNow()) })] : []),
        slashExtension(menus.slash),
        mentionExtension(menus.mention),
        smartLinkExtension(menus.items),
        ChangedBlocks,
        ActiveCell,
        Extension.create({
          name: "pageKeys",
          addKeyboardShortcuts() {
            return {
              "Mod-s": () => {
                latest.current.onSaveNow();
                return true;
              },
              // ⌘K links the selection; with nothing to link it stays the app's search.
              "Mod-k": ({ editor: current }) => prepareLink(current as Editor) && menus.links.open(),
            };
          },
        }),
      ],
      // A live page's content comes from the room's document.
      ...(room ? {} : { content: sync.content }),
      editable,
      immediatelyRender: true,
      shouldRerenderOnTransaction: false,
      enableContentCheck: false,
      editorProps: {
        attributes: { class: "page-prose", "aria-label": `Page ${node.name}`, spellcheck: "true" },
        handleClick: (view, _pos, event) => {
          const link = (event.target as HTMLElement | null)?.closest?.("a[href]");
          if (!link || !view.dom.contains(link)) return false;
          if (view.editable && !(event.metaKey || event.ctrlKey)) return false;
          event.preventDefault();
          // A click opens it where the page isn't written in, ⌘-click where it is.
          openLink(link.getAttribute("href") ?? "");
          return true;
        },
      },
      onCreate: ({ editor: created }) => {
        if (room) return;
        if (!sync.settle(created.state.doc)) {
          setLocked(true);
          created.setEditable(false, false);
        }
      },
      onUpdate: ({ editor: updated }) => {
        // The room saves a live page.
        if (room) return;
        const text = sync.change(updated.state.doc);
        if (text !== null) latest.current.onChange(text);
      },
    },
    [],
  );

  // Text that changed outside (an agent's save, "Show theirs", an undo) reloads the page in
  // place, keeping the scroll position. The page's own echo never does.
  useEffect(() => {
    if (!editor || editor.isDestroyed || sync.isEcho(value)) return;
    // A live page changes through its room; the text only says where what changed last is.
    if (room) {
      sync.reload(value);
      return;
    }
    const top = scroller.current?.scrollTop ?? 0;
    const { from, to } = editor.state.selection;
    sync.reload(value);
    setFrontMatter(sync.source.frontMatter);
    editor.chain().setMeta("addToHistory", false).setContent(sync.content, { emitUpdate: false }).run();
    const size = editor.state.doc.content.size;
    editor.commands.setTextSelection({ from: Math.min(from, size), to: Math.min(to, size) });
    const settled = sync.settle(editor.state.doc);
    setLocked(!settled);
    // Now, and again after the browser lays the new blocks out (scroll anchoring can move it).
    if (scroller.current) scroller.current.scrollTop = top;
    requestAnimationFrame(() => {
      if (scroller.current) scroller.current.scrollTop = top;
    });
  }, [editor, sync, value, room]);

  useEffect(() => {
    if (!editor || editor.isDestroyed) return;
    const next = editable && !locked;
    if (editor.isEditable !== next) editor.setEditable(next, false);
  }, [editor, editable, locked]);

  // What changed last, marked for the bars beside it (./changed-bars.tsx), and the bars' words while
  // anything is marked. While a newer change is read, what is marked stays.
  const change = useShownChange(node, value);
  const [changed, setChanged] = useState<string | null>(null);
  useEffect(() => {
    if (!editor || editor.isDestroyed || change === undefined) return;
    const { state } = editor;
    // A live page can be ahead of its saved text: the lines are found in the text, and what is on them in the page.
    const saved = room && change ? pageKit().schema.nodeFromJSON(pageContent(sync.source)) : state.doc;
    const blocks = carryBlocks(changedBlocks(saved, sync.source, change?.hunks ?? []), saved, state.doc);
    if (blocks.length || markedBlocks(changedKey.getState(state)).length)
      editor.view.dispatch(state.tr.setMeta(changedKey, changedDecorations(state.doc, blocks)).setMeta("addToHistory", false));
    setChanged(blocks.length && change ? change.label : null);
  }, [editor, sync, change, value, room]);

  useCursorWhenMade(node.id, editor && editable && !locked ? () => editor.commands.focus("start") : null);
  useKeptSpot(editor, scroller, spot);

  const context = useMemo<PageContextValue>(
    () => ({ node, filePath, editable: editable && !locked, openSource: () => latest.current.onOpenSource(), saveNow: () => latest.current.onSaveNow() }),
    [node, filePath, editable, locked],
  );
  const canEdit = editable && !locked;

  return (
    <PageContext value={context}>
      <div ref={scroller} className="otterflo-page @container/page min-h-0 flex-1 overflow-y-auto [overflow-anchor:none]">
        <div
          ref={surface}
          className={cn(PAGE_SURFACE, followed ? "pt-0 pb-0" : "pb-32", !canEdit && "is-readonly")}
          onMouseDown={(event) => {
            // A click below the last block puts the caret at the end, as in a page. Below a table
            // (or a divider, an image), whose end isn't a place to type on, it's on a new line.
            if (event.target === event.currentTarget && editor && canEdit) {
              event.preventDefault();
              const last = editor.state.doc.lastChild;
              if (last && (last.type.name === "table" || last.isAtom) && event.clientY > editor.view.dom.getBoundingClientRect().bottom) {
                const end = editor.state.doc.content.size;
                editor.chain().insertContentAt(end, { type: "paragraph" }).focus("end").run();
              } else editor.commands.focus("end");
            }
          }}
        >
          {frontMatter !== null ? (
            <div className="pb-2">
              <Button
                variant="ghost"
                size="sm"
                className="-ml-2 text-muted-foreground"
                onClick={() => (canEdit ? latest.current.onOpenSource() : undefined)}
                disabled={!canEdit}
                title="The file's front matter. Edit it in Markdown."
              >
                <HugeiconsIcon icon={PropertyViewIcon} strokeWidth={1.75} data-icon="inline-start" />
                Properties
              </Button>
            </div>
          ) : null}
          <EditorContent editor={editor} />
          {editor ? <SmartLinks editor={editor} store={menus.items} filePath={filePath} /> : null}
          {editor && canEdit ? (
            <>
              <BlockHandle editor={editor} page={surface} />
              <TableControls editor={editor} page={surface} />
            </>
          ) : null}
          {changed ? <ChangedBars surface={surface} editor={editor} label={changed} /> : null}
          {editor && room ? <LivePageLayer editor={editor} room={room} nodeId={node.id} scroller={scroller} surface={surface} /> : null}
        </div>
      </div>
      {editor && canEdit ? (
        <>
          <SelectionToolbar editor={editor} links={menus.links} />
          <SlashMenuList menu={menus.slash} />
          <MentionMenuList menu={menus.mention} />
        </>
      ) : null}
    </PageContext>
  );
}
