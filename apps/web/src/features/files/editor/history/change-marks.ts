import { Extension, Mark, Node, type AnyExtension, type NodeViewRenderer } from "@tiptap/core";
import type { Node as PMNode } from "@tiptap/pm/model";
import { Plugin, PluginKey } from "@tiptap/pm/state";
import { Decoration, DecorationSet } from "@tiptap/pm/view";

/*
 * What a page's schema needs to hold a change (./page-change.ts): blocks that went or came, words
 * that did, lines of code with a sign, and a line in place of a part nobody touched. How they look is
 * in ./page-change.css.
 */

const BLOCKS = [
  "paragraph",
  "heading",
  "blockquote",
  "callout",
  "codeBlock",
  "horizontalRule",
  "rawBlock",
  "bulletList",
  "orderedList",
  "taskList",
  "listItem",
  "taskItem",
  "table",
  "tableRow",
  "tableHeader",
  "tableCell",
];

const seenBy = (name: string, types: string[]) => ({ types, attributes: { [name]: { default: null, rendered: false } } });

/** How far a block pushes in what is inside it, in px: the signs of a change stand in the page's margin all the same (page.css). */
const INSET: Record<string, number> = { orderedList: 22, taskItem: 27, blockquote: 16, callout: 14 };

/** A list that went or came whole has its color and its sign on each item. */
const LISTS = new Set(["bulletList", "orderedList", "taskList"]);

/** Colors for everything in the document that a change marked. */
export function changeDecorations(doc: PMNode): DecorationSet {
  const found: Decoration[] = [];
  const walk = (parent: PMNode, start: number, inset: number, ofAll: string | null = null) =>
    parent.forEach((node, offset) => {
      const from = start + offset;
      const { lines, number, ...own } = node.attrs as { change?: string | null; lines?: string | null; number?: number | null };
      const change = own.change ?? ofAll;
      const inside = inset + (INSET[node.type.name] ?? (node.type.name === "listItem" && parent.type.name === "bulletList" ? 22 : 0));
      if (change && LISTS.has(node.type.name)) return walk(node, from + 1, inside, change);
      if (change || number) {
        found.push(
          Decoration.node(from, from + node.nodeSize, {
            ...(change ? { "data-change": change, style: `--inset: ${inset}px` } : {}),
            ...(number ? { value: String(number) } : {}),
          }),
        );
      }
      if (lines) found.push(...codeLines(node, from + 1, lines));
      if (node.isTextblock || node.isAtom) return;
      walk(node, from + 1, inside);
    });
  walk(doc, 0, 0);
  return DecorationSet.create(doc, found);
}

const SIGNED = { "-": "removed", "+": "added" } as const;

function codeLines(node: PMNode, start: number, signs: string): Decoration[] {
  let at = start;
  return node.textContent.split("\n").flatMap((line, index) => {
    const from = at;
    at += line.length + 1;
    const change = SIGNED[signs[index] as "-" | "+"];
    // An empty line has nothing to color.
    return change && line ? [Decoration.inline(from, from + line.length, { "data-line": change })] : [];
  });
}

const key = new PluginKey<DecorationSet>("pageChange");

const ChangeMarks = Extension.create({
  name: "pageChange",
  addGlobalAttributes: () => [seenBy("change", BLOCKS), seenBy("lines", ["codeBlock"]), seenBy("number", ["listItem"])],
  addProseMirrorPlugins: () => [
    new Plugin<DecorationSet>({
      key,
      state: {
        init: (_, { doc }) => changeDecorations(doc),
        apply: (tr, before) => (tr.docChanged ? changeDecorations(tr.doc) : before),
      },
      props: { decorations: (state) => key.getState(state) },
    }),
  ],
});

/** Around everything else on the same words, so that a link and bold words in it are on one chip. */
const OUTERMOST = 2_000;

const Went = Mark.create({ name: "went", priority: OUTERMOST, renderHTML: () => ["del", 0] });
const Came = Mark.create({ name: "came", priority: OUTERMOST, renderHTML: () => ["ins", 0] });

const Fold = Node.create<{ view: NodeViewRenderer | null }>({
  name: "fold",
  group: "block",
  atom: true,
  selectable: false,
  addOptions: () => ({ view: null }),
  addAttributes: () => ({
    index: { default: 0, rendered: false },
    label: { default: "", rendered: false },
    rest: { default: false, rendered: false },
    open: { default: false, rendered: false },
  }),
  renderHTML: ({ node }) => ["div", { "data-fold": "" }, String(node.attrs.label)],
  renderText: () => "",
  addNodeView() {
    return this.options.view;
  },
});

export const changeExtensions = (fold: NodeViewRenderer | null = null): AnyExtension[] => [ChangeMarks, Went, Came, Fold.configure({ view: fold })];
