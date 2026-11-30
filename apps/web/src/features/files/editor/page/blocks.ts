import type { ChainedCommands, Editor, Range } from "@tiptap/core";
import {
  CheckListIcon,
  CodeIcon,
  Heading01Icon,
  Heading02Icon,
  Heading03Icon,
  Image01Icon,
  InformationCircleIcon,
  LeftToRightBlockQuoteIcon,
  LeftToRightListBulletIcon,
  LeftToRightListNumberIcon,
  SolidLine01Icon,
  Table01Icon,
  TextIcon,
  type IconSvgElement,
} from "@otterflo/ui/lib/icons";

/*
 * The blocks a page can hold, as the "/" menu lists them (W65): name, hint, the Markdown that
 * makes them (the chip), and what picking one does. "Turn into" uses the same list.
 */

export type BlockId =
  | "text"
  | "heading1"
  | "heading2"
  | "heading3"
  | "bulletList"
  | "orderedList"
  | "taskList"
  | "quote"
  | "code"
  | "table"
  | "divider"
  | "callout"
  | "image";

export interface BlockKind {
  id: BlockId;
  label: string;
  hint: string;
  /** What to type at the start of a line instead. */
  chip?: string;
  icon: IconSvgElement;
  /** Words the filter also matches. */
  keywords: string;
  /** Menu sections: a line goes between groups. */
  group: number;
  /** Whether "Turn into" offers it (blocks that wrap or replace a paragraph's text). */
  turnInto: boolean;
}

export const BLOCKS: readonly BlockKind[] = [
  { id: "text", label: "Text", hint: "Plain paragraph", icon: TextIcon, keywords: "paragraph plain", group: 0, turnInto: true },
  { id: "heading1", label: "Heading 1", hint: "Page section", chip: "#", icon: Heading01Icon, keywords: "h1 title", group: 0, turnInto: true },
  { id: "heading2", label: "Heading 2", hint: "Subsection", chip: "##", icon: Heading02Icon, keywords: "h2", group: 0, turnInto: true },
  { id: "heading3", label: "Heading 3", hint: "Small heading", chip: "###", icon: Heading03Icon, keywords: "h3", group: 0, turnInto: true },
  { id: "bulletList", label: "Bulleted list", hint: "Simple list", chip: "-", icon: LeftToRightListBulletIcon, keywords: "bullets unordered ul", group: 1, turnInto: true },
  { id: "orderedList", label: "Numbered list", hint: "Ordered steps", chip: "1.", icon: LeftToRightListNumberIcon, keywords: "numbers ordered ol", group: 1, turnInto: true },
  { id: "taskList", label: "To-do", hint: "Tick off tasks", chip: "[]", icon: CheckListIcon, keywords: "todo task checkbox checklist", group: 1, turnInto: true },
  { id: "quote", label: "Quote", hint: "Pull a quote", chip: ">", icon: LeftToRightBlockQuoteIcon, keywords: "blockquote", group: 2, turnInto: true },
  { id: "code", label: "Code", hint: "With syntax", chip: "```", icon: CodeIcon, keywords: "code block snippet pre", group: 2, turnInto: true },
  { id: "table", label: "Table", hint: "Rows and columns", icon: Table01Icon, keywords: "grid", group: 2, turnInto: false },
  { id: "divider", label: "Divider", hint: "Section break", chip: "---", icon: SolidLine01Icon, keywords: "hr rule line separator", group: 2, turnInto: false },
  { id: "callout", label: "Callout", hint: "Note, tip, warning", icon: InformationCircleIcon, keywords: "note tip warning alert important caution", group: 2, turnInto: true },
  { id: "image", label: "Image", hint: "From this folder", icon: Image01Icon, keywords: "picture photo", group: 3, turnInto: false },
];

/** The blocks whose name, hint or keywords contain every word typed. */
export function filterBlocks(query: string, blocks: readonly BlockKind[] = BLOCKS): BlockKind[] {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean);
  if (!words.length) return [...blocks];
  return blocks.filter((block) => {
    const haystack = `${block.label} ${block.hint} ${block.keywords} ${block.chip ?? ""}`.toLowerCase();
    return words.every((word) => haystack.includes(word));
  });
}

/** Applies a block kind to the selection's block, inside an existing chain. */
function applyBlock(chain: ChainedCommands, id: BlockId): ChainedCommands {
  switch (id) {
    case "text":
      return chain.clearNodes().setParagraph();
    case "heading1":
    case "heading2":
    case "heading3":
      return chain.clearNodes().setHeading({ level: Number(id.slice(-1)) as 1 | 2 | 3 });
    case "bulletList":
      return chain.clearNodes().toggleBulletList();
    case "orderedList":
      return chain.clearNodes().toggleOrderedList();
    case "taskList":
      return chain.clearNodes().toggleTaskList();
    case "quote":
      return chain.clearNodes().wrapIn("blockquote");
    case "code":
      return chain.clearNodes().setCodeBlock();
    case "callout":
      return chain.clearNodes().wrapIn("callout", { kind: "note" });
    case "table":
      return chain.insertTable({ rows: 3, cols: 3, withHeaderRow: true });
    case "divider":
      return chain.setHorizontalRule();
    case "image":
      return chain;
  }
}

/** The "/" menu: replaces the typed `/query` with the block. */
export function insertBlock(editor: Editor, range: Range, id: BlockId): void {
  applyBlock(editor.chain().focus().deleteRange(range), id).run();
}

/** "Turn into": the selection's blocks become this kind. */
export function turnInto(editor: Editor, id: BlockId): void {
  applyBlock(editor.chain().focus(), id).run();
}

/** The kind of block the selection is in, for "Turn into". */
export function currentBlock(editor: Editor): BlockId | null {
  if (editor.isActive("codeBlock")) return "code";
  if (editor.isActive("taskList")) return "taskList";
  if (editor.isActive("orderedList")) return "orderedList";
  if (editor.isActive("bulletList")) return "bulletList";
  if (editor.isActive("callout")) return "callout";
  if (editor.isActive("blockquote")) return "quote";
  for (const level of [1, 2, 3] as const) if (editor.isActive("heading", { level })) return `heading${level}`;
  if (editor.isActive("paragraph")) return "text";
  return null;
}
