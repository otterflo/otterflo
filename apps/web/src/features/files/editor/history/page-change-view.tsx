import { EditorContent, NodeViewWrapper, ReactNodeViewRenderer, useEditor, type NodeViewProps } from "@tiptap/react";
import type { JSONContent } from "@tiptap/core";
import { useMemo, useState, type ReactNode } from "react";
import { useTreeState } from "@/lib/storage/workspace-storage";
import { pathOf, type TreeNode } from "@/lib/tree/tree-state";
import { pageExtensions, pageKit } from "../page/extensions";
import { createPageMarked } from "../page/markdown-model";
import { CodeBlockView, ImageView, RawBlockView, RawInlineView } from "../page/node-views";
import { PageContext, type PageContextValue } from "../page/page-context";
import { smartLinkExtension, SmartLinkStore } from "../page/smart-link-plugin";
import { SmartLinks } from "../page/smart-links";
import { useOpenLink } from "../page/use-open-link";
import { changeExtensions } from "./change-marks";
import { FoldLine } from "./fold-line";
import { pageChange, wholePage, type PageChange } from "./page-change";
import "../page/page.css";
import "./page-change.css";

export interface PageChangeProps {
  node: TreeNode;
  /** The page's Markdown before the change. Null: it was made here, or that version can't be read. */
  before: string | null;
  after: string;
  /** What a screen reader calls it. */
  label: string;
  /** In place of a change that shows nothing on the page: only how it is written is another. */
  unseen: ReactNode;
}

/** A change as the page it was made to (./page-change.ts), to read and not to write in. */
export default function PageChangeView({ before, after, unseen, ...page }: PageChangeProps) {
  const change = useMemo(() => (before === null ? wholePage(after, pageKit()) : pageChange(before, after, pageKit())), [before, after]);
  const [drawn, setDrawn] = useState({ change, count: 0 });
  // The page is drawn once, so another change is another page.
  if (drawn.change !== change) setDrawn({ change, count: drawn.count + 1 });
  return change ? <ChangedPage key={drawn.count} change={change} {...page} /> : unseen;
}

function ChangedPage({ node, change, label }: { node: TreeNode; change: PageChange; label: string }) {
  const filePath = pathOf(useTreeState(), node.id) ?? node.path;
  const openLink = useOpenLink(filePath);
  const [links] = useState(() => new SmartLinkStore());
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
        }),
        smartLinkExtension(links),
        ...changeExtensions(ReactNodeViewRenderer(withFolded(change.folded))),
      ],
      content: change.doc,
      editable: false,
      immediatelyRender: true,
      shouldRerenderOnTransaction: false,
      enableContentCheck: false,
      editorProps: {
        attributes: { class: "page-prose page-change", role: "document", "aria-label": label },
        handleClick: (view, _pos, event) => {
          const link = (event.target as HTMLElement | null)?.closest?.("a[href]");
          if (!link || !view.dom.contains(link)) return false;
          event.preventDefault();
          openLink(link.getAttribute("href") ?? "");
          return true;
        },
      },
    },
    [],
  );
  const page = useMemo<PageContextValue>(() => ({ node, filePath, editable: false, openSource: () => {} }), [node, filePath]);
  return (
    <PageContext.Provider value={page}>
      {/* The colors reach 8px beyond the text. */}
      <div className="otterflo-page is-readonly px-2">
        <EditorContent editor={editor} />
        {editor ? <SmartLinks editor={editor} store={links} filePath={filePath} /> : null}
      </div>
    </PageContext.Provider>
  );
}

/** A line in place of what nobody changed. A press puts it back on the page, under the line, and another takes it away. */
function withFolded(folded: readonly JSONContent[][]) {
  return function Fold({ node, editor, getPos }: NodeViewProps) {
    const { index, label, rest, open } = node.attrs as { index: number; label: string; rest: boolean; open: boolean };
    const turn = () => {
      const at = getPos();
      if (at === undefined) return;
      const { state, view } = editor;
      const nodes = (folded[index] ?? []).map((each) => state.schema.nodeFromJSON(each));
      const from = at + node.nodeSize;
      const tr = state.tr.setNodeMarkup(at, undefined, { ...node.attrs, open: !open });
      if (!open) tr.insert(from, nodes);
      // Nothing comes after the rest of a change, and what is folded in it may be open.
      else tr.delete(from, rest ? state.doc.content.size : from + nodes.reduce((size, each) => size + each.nodeSize, 0));
      view.dispatch(tr);
    };
    return (
      <NodeViewWrapper data-fold="" contentEditable={false}>
        <FoldLine isOpen={open} onTurn={turn}>
          {label}
        </FoldLine>
      </NodeViewWrapper>
    );
  };
}
