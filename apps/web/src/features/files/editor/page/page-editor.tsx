import { Extension, type Editor } from "@tiptap/core";
import { isChangeOrigin } from "@tiptap/extension-collaboration";
import type { Transaction } from "@tiptap/pm/state";
import { EditorContent, ReactNodeViewRenderer, useEditor } from "@tiptap/react";
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { Button } from "@otterflo/ui/components/button";
import { HugeiconsIcon, PropertyViewIcon } from "@otterflo/ui/lib/icons";
import { prefersReducedMotion } from "@otterflo/ui/lib/halftone-sea";
import { cn } from "@otterflo/ui/lib/utils";
import { childrenOf, listFiles, nodeAtPath, pathOf, type TreeNode } from "@/lib/tree/tree-state";
import { useActiveWorkspace } from "@/lib/api/use-workspace";
import { useTreeState } from "@/lib/storage/workspace-storage";
import { useOpenItem } from "@/shell/use-open-item";
import { itemFromHref } from "@/features/chats/item-cards/item-links";
import { LivePageLayer, liveExtensions } from "@/features/live/page-presence";
import { useMemoryPageActions } from "@/features/memory/page-actions";
import { memoryFileExtension } from "@/features/memory/page-plugins";
import { displayName, fileRole } from "../../display-name";
import { fileKind } from "../../file-kinds";
import { useFileActions } from "../../use-file-actions";
import type { FileBodyProps } from "../file-body";
import { AgentReview, clampPassage, reviewDecorations, reviewKey, reviewMarks, reviewPassages, stepPassage } from "./agent-review";
import { BlockHandle } from "./block-handle";
import { createPageKit, pageExtensions } from "./extensions";
import { createPageMarked, PageSync } from "./markdown-model";
import { MentionMenu, MentionMenuList, mentionExtension } from "./mention-menu";
import { CodeBlockView, ImageView, RawBlockView, RawInlineView } from "./node-views";
import { PageContext, type PageContextValue } from "./page-context";
import { resolvePath } from "./paths";
import { ChangeRow, ReviewLayer } from "./review-layer";
import { LinkRequest, prepareLink, SelectionToolbar } from "./selection-toolbar";
import { SlashMenu, SlashMenuList, slashExtension } from "./slash-menu";
import { smartLinkExtension, SmartLinkStore } from "./smart-link-plugin";
import { SmartLinks } from "./smart-links";
import { ActiveCell, TableControls } from "./table-controls";
import "./page.css";

/*
 * A Markdown file's page (Paper "Web app · Editing in place", W64–W66, W70a): the file edited in
 * place with Tiptap. ./markdown-model.ts keeps every untouched byte; this file wires the editor
 * to the panel (FileBodyProps), the menus, the handles and an agent's review.
 *
 * A live page (contracts/live.md, `live`) binds the editor to its room's Yjs document instead:
 * people's carets and selections show, undo is only your own, and the room saves the page.
 */

/** One parser and serializer for every page: they hold no state of their own. */
let sharedKit: ReturnType<typeof createPageKit> | null = null;

/**
 * The page's column: 720 of text with room for the block handle and the agent mark in the left
 * margin. A pane narrower than 720 (the 500 file panel beside a chat) keeps 32 at the left and 24
 * at the right, so the text has the room; the handle shows only its ⋮⋮ there (block-handle.tsx).
 * The scroll area is the container (`@container/page`).
 */
export const PAGE_SURFACE = "relative mx-auto flex w-full max-w-[856px] flex-col pt-9 pr-6 pl-8 @min-[720px]/page:pr-16 @min-[720px]/page:pl-18";

const pageKit = () => (sharedKit ??= createPageKit());

export interface PageEditorProps extends FileBodyProps {
  /** Shows the raw Markdown (Markdown in the bar's Page | Markdown switch). */
  onOpenSource: () => void;
  /** Something follows the page in its column (a task's activity): less room after its last block. */
  followed?: boolean;
  /** Above the page's first block, in its column and its scroll: a skill's properties. */
  header?: ReactNode;
  /** The empty first block's hint, when not a page's "Untitled". */
  placeholderText?: { heading?: string; paragraph?: string };
}

function placeholder({ node, pos }: { node: { type: { name: string }; attrs: Record<string, unknown> }; pos: number }): string {
  if (node.type.name === "heading") return pos === 0 ? "Untitled" : `Heading ${String(node.attrs.level ?? "")}`;
  if (node.type.name === "paragraph") return "Write, or type / for blocks and @ for tasks and files";
  return "";
}

export default function PageEditor(props: PageEditorProps) {
  // A live page's editor belongs to one room document; a new document is a new editor.
  const live = props.live ?? null;
  return <PageEditorView key={live ? `live:${live.room.node}:${live.snapshot.docKey}` : "versions"} {...props} />;
}

function PageEditorView({
  node,
  value,
  onChange,
  onSaveNow,
  editable,
  review,
  reviewing,
  reviewControls,
  onOpenSource,
  live = null,
  followed = false,
  header,
  placeholderText,
}: PageEditorProps) {
  const tree = useTreeState();
  const actions = useFileActions();
  const opener = useOpenItem();
  const { workspace } = useActiveWorkspace();
  const memoryPage = useMemoryPageActions(workspace.id);
  // A memory file (contracts/memory.md, "In the editor"): facts as bullets, their comments as
  // chips, a fact taken out forgotten through the API, Past folded. Decided when the page opens.
  const [memoryFile] = useState(() => fileRole(node, tree) === "memory");
  const filePath = pathOf(tree, node.id) ?? node.path;
  const scroller = useRef<HTMLDivElement>(null);
  const surface = useRef<HTMLDivElement>(null);
  // The review's Keep, for ⌘↵ with the caret in the text.
  const keepNow = review?.mine && reviewing && reviewControls && !reviewControls.keeping && !reviewControls.rewinding ? reviewControls.keep : null;
  const latest = useRef({ onChange, onSaveNow, onOpenSource, filePath, tree, node, actions, opener, slug: workspace.slug, memoryPage, placeholderText, keepNow });
  latest.current = { onChange, onSaveNow, onOpenSource, filePath, tree, node, actions, opener, slug: workspace.slug, memoryPage, placeholderText, keepNow };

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
        AgentReview,
        // While an agent's changes wait, ⌘↵ keeps them, the caret in the text or not (⇧↵ still
        // breaks the line). ⌘⌫ stays the text's: Rewind's key works outside it.
        Extension.create({
          name: "pageReviewKeys",
          priority: 1000,
          addKeyboardShortcuts() {
            return {
              "Mod-Enter": () => {
                const keep = latest.current.keepNow;
                if (!keep) return false;
                keep();
                return true;
              },
            };
          },
        }),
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

  /**
   * ⌘-click on a link: a site opens in a new tab. A file, a task or another item of the workspace
   * is a smart link (./smart-link-plugin.ts), which a plain click opens; one still showing as it
   * was written opens from here, where it opens from the page (shell/open-item.ts: in Files a tab,
   * a folder in the tree, a task's page, a chat beside).
   */
  function openLink(href: string) {
    const { filePath: from, tree: state, actions: files, opener: open, slug } = latest.current;
    const path = resolvePath(from, href);
    if (path !== null) {
      const target = nodeAtPath(state, path);
      if (target) files.open(target.id);
      return;
    }
    const item = itemFromHref(href, { origin: globalThis.location?.origin ?? "", slug });
    if (item) open.openRef(item);
    else if (/^(?:https?:|mailto:)/i.test(href)) window.open(href, "_blank", "noopener,noreferrer");
  }

  // Text that changed outside (an agent's save, "Show theirs", a rewind) reloads the page in
  // place, keeping the scroll position. The page's own echo never does.
  useEffect(() => {
    if (!editor || editor.isDestroyed || sync.isEcho(value)) return;
    // A live page changes through its room; the text only keeps an agent's review in step.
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

  // An agent's changes waiting for Keep / Rewind (W66a; First Light, "File + chat"): each passage
  // on the tint, the reviewer's row under the current one (the first until they step), and
  // anyone else's "Suggested by" line under each (review-layer.tsx).
  const [current, setCurrent] = useState(0);
  const currentRef = useRef(0);
  // How many passages the page marks; null until it has looked.
  const [passageCount, setPassageCount] = useState<number | null>(null);
  const scrollToCurrent = useRef(false);
  const latestReview = review?.changes.latestVersion ?? null;
  useEffect(() => {
    currentRef.current = 0;
    setCurrent(0);
  }, [latestReview]);
  const step = useCallback(
    (direction: 1 | -1) => {
      const next = stepPassage(currentRef.current, direction, passageCount ?? 0);
      currentRef.current = next;
      scrollToCurrent.current = true;
      setCurrent(next);
    },
    [passageCount],
  );

  useEffect(() => {
    if (!editor || editor.isDestroyed) return;
    const mark = () => {
      if (editor.isDestroyed) return;
      const shown = reviewing && review ? review : null;
      const marks = shown ? reviewMarks(editor.state.doc, sync.source, shown.hunks) : [];
      const passages = reviewPassages(marks);
      const at = clampPassage(currentRef.current, passages.length);
      const rows = shown
        ? shown.mine
          ? { passages: passages.slice(at, at + 1), kind: "row" as const }
          : { passages, kind: "note" as const }
        : null;
      editor.view.dispatch(
        editor.state.tr.setMeta(reviewKey, reviewDecorations(editor.state.doc, marks, rows)).setMeta("addToHistory", false),
      );
      setPassageCount(shown ? passages.length : null);
      if (scrollToCurrent.current) {
        scrollToCurrent.current = false;
        const first = editor.view.dom.querySelector(`[data-hunk-index="${passages[at]?.hunk ?? -1}"]`);
        first?.scrollIntoView({ block: "center", behavior: prefersReducedMotion() ? "auto" : "smooth" });
      }
    };
    mark();
    if (!room) return;
    // Someone else's edit redraws a live page from its document: draw the marks again.
    let frame = 0;
    const again = ({ transaction }: { transaction: Transaction }) => {
      if (!isChangeOrigin(transaction)) return;
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(mark);
    };
    editor.on("transaction", again);
    return () => {
      editor.off("transaction", again);
      cancelAnimationFrame(frame);
    };
  }, [editor, sync, review, reviewing, value, room, current]);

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
          className={cn(PAGE_SURFACE, followed ? "pb-10" : "pb-32", !canEdit && "is-readonly")}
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
          {header}
          {frontMatter !== null && !header ? (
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
          {/* Changes the page can't show in place (only the front matter changed): the row on top. */}
          {review?.mine && reviewing && reviewControls && passageCount === 0 ? (
            <ChangeRow className="-mt-1 mb-3 -ml-1" review={review} controls={reviewControls} />
          ) : null}
          <EditorContent editor={editor} />
          {editor ? <SmartLinks editor={editor} store={menus.items} filePath={filePath} /> : null}
          {editor && canEdit ? (
            <>
              <BlockHandle editor={editor} page={surface} />
              <TableControls editor={editor} page={surface} />
            </>
          ) : null}
          {editor && review && reviewing && passageCount ? (
            <ReviewLayer
              surface={surface}
              editor={editor}
              review={review}
              controls={reviewControls}
              current={clampPassage(current, passageCount)}
              count={passageCount}
              onStep={step}
              editable={canEdit}
            />
          ) : null}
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
