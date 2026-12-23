import { Extension } from "@tiptap/core";
import type { Mark, Node as PMNode } from "@tiptap/pm/model";
import { Plugin, PluginKey, type EditorState, type Selection, type Transaction } from "@tiptap/pm/state";
import { Decoration, DecorationSet } from "@tiptap/pm/view";
import { nodeAtPath, type TreeState } from "@/lib/tree/tree-state";
import { itemFromHref, taskKeyOf, workspacePathOf, type ItemRef, type LinkPlace } from "@/features/chats/item-cards/item-links";
import { namesIn } from "@/features/chats/item-cards/item-marks";
import { resolvePath } from "./paths";

/*
 * Files, tasks and the workspace's other items named in a page, drawn as links (Paper "Tasks ·
 * Smart links"): a task's ID (`MKT-4`), a workspace path (`/Marketing/SEO/report.md`), either one
 * as code, and Markdown links to them. The Markdown never changes: what was written stays in the
 * document, hidden under a widget that draws the item's mention, the one chat answers draw
 * (./smart-links.tsx puts it in). With the caret in it or beside it, it shows as it was written,
 * to edit. Only items the person can see are drawn; the rest stays text.
 *
 * Plain ProseMirror, so the rules are tested without a DOM.
 */

/** At most this many different items in one page are looked up; the rest stay as written. */
export const MAX_PAGE_ITEMS = 60;

/** What finding needs of the workspace. A new object means everything is looked for again. */
export interface LinkScope {
  tree: TreeState;
  /** The teams' task prefixes, upper case (`MKT`). */
  prefixes: ReadonlySet<string>;
  place: LinkPlace;
  /** The page's own path: links to files are written relative to it. */
  filePath: string;
}

export interface SmartLink {
  from: number;
  to: number;
  item: ItemRef;
  /** The item as a key: the same item named twice has the same one. */
  key: string;
  /** A link's own words, when they say more than the item's name: the link reads as it was written. */
  label: string | null;
  /** The marks around the text (bold, italic), so its link is drawn inside them. */
  marks: readonly Mark[];
}

export function itemKey(item: ItemRef): string {
  switch (item.kind) {
    case "task":
      return `task:${item.taskId}`;
    case "project":
      return `project:${item.projectId}`;
    case "node":
      return `node:${item.nodeId}`;
    case "chat":
      return `chat:${item.chatId}`;
    case "routine":
      return `routine:${item.routineId}`;
    case "database":
      return `database:${item.sourceId}`;
    case "account":
      return `account:${item.accountId}`;
    case "table":
      return `table:${item.sourceId}:${item.tableId}`;
  }
}

// Finding -----------------------------------------------------------------------------------

/** A stretch of a block's text: a link's (all with one address), a piece of code, or words. */
interface Stretch {
  from: number;
  text: string;
  link: string | null;
  code: boolean;
  marks: readonly Mark[];
  /** Whether text comes right before it, not the block's start, a line break or an image. */
  joined: boolean;
}

function stretchesOf(block: PMNode): Stretch[] {
  const out: Stretch[] = [];
  let open = false;
  block.forEach((child, offset) => {
    if (!child.isText) {
      open = false;
      return;
    }
    const link = (child.marks.find((mark) => mark.type.name === "link")?.attrs.href as string | undefined) ?? null;
    const code = child.marks.some((mark) => mark.type.name === "code");
    const last = out.at(-1);
    // Code is one name each; words and a link's text run on through bold and italic.
    if (open && last && last.link === link && last.code === code && !(code && link === null)) last.text += child.text;
    else out.push({ from: offset, text: child.text ?? "", link, code, marks: child.marks.filter((mark) => mark.type.name !== "link" && mark.type.name !== "code"), joined: open });
    open = true;
  });
  return out;
}

const DESTINATION = /^(?:https?:\/\/|\/|\.{1,2}\/)/i;

/** A link's own words, or null when they only say what the item's mention says: its address, its task's ID, its file's name. */
function ownWords(text: string, item: ItemRef, href: string, tree: TreeState): string | null {
  const words = text.trim();
  if (!words || words === href || DESTINATION.test(words)) return null;
  if (item.kind === "task" && new RegExp(`^${item.taskId}(?![\\w-])`, "i").test(words)) return null;
  if (item.kind === "node") {
    const name = tree.nodes.get(item.nodeId)?.name;
    if (name === words) return null;
  }
  return words;
}

const nodeRef = (nodeId: string): ItemRef => ({ kind: "node", nodeId });

function linkedItem(href: string, scope: LinkScope): ItemRef | null {
  const item = itemFromHref(href, scope.place);
  if (item) return item;
  const path = resolvePath(scope.filePath, href);
  const node = path === null ? undefined : nodeAtPath(scope.tree, path);
  return node ? nodeRef(node.id) : null;
}

/** The items a block names, at positions from the block's own start. */
function linksInBlock(block: PMNode, scope: LinkScope): SmartLink[] {
  const out: SmartLink[] = [];
  let last = " ";
  for (const stretch of stretchesOf(block)) {
    const before = stretch.joined ? last : " ";
    const add = (start: number, end: number, item: ItemRef, label: string | null = null) =>
      out.push({ from: stretch.from + start, to: stretch.from + end, item, key: itemKey(item), label, marks: stretch.marks });
    if (stretch.link !== null) {
      const item = linkedItem(stretch.link, scope);
      if (item) add(0, stretch.text.length, item, ownWords(stretch.text, item, stretch.link, scope.tree));
    } else if (stretch.code) {
      const taskId = taskKeyOf(stretch.text, scope.prefixes);
      const path = taskId ? null : workspacePathOf(stretch.text);
      const node = path ? nodeAtPath(scope.tree, path) : undefined;
      if (taskId) add(0, stretch.text.length, { kind: "task", taskId });
      else if (node) add(0, stretch.text.length, nodeRef(node.id));
    } else {
      // The character before says whether a name starts here ("**x**MKT-4" is one word).
      for (const { start, end, key, nodeId } of namesIn(before + stretch.text, scope.prefixes, scope.tree)) {
        const item: ItemRef | null = key ? { kind: "task", taskId: key } : nodeId ? nodeRef(nodeId) : null;
        if (item && start > 0) add(start - 1, end - 1, item);
      }
    }
    last = stretch.text.at(-1) ?? " ";
  }
  return out;
}

/** Blocks don't change, so each is read once for a scope: typing reads one paragraph again, not the page. */
const blockCache = new WeakMap<PMNode, { scope: LinkScope; links: SmartLink[] }>();

/** Every item the page names, in order. Code blocks are code. */
export function findSmartLinks(doc: PMNode, scope: LinkScope): SmartLink[] {
  const out: SmartLink[] = [];
  const items = new Set<string>();
  doc.descendants((node, pos) => {
    if (!node.isTextblock) return true;
    if (node.type.spec.code) return false;
    let known = blockCache.get(node);
    if (known?.scope !== scope) {
      known = { scope, links: linksInBlock(node, scope) };
      blockCache.set(node, known);
    }
    for (const link of known.links) {
      if (!items.has(link.key) && items.size >= MAX_PAGE_ITEMS) continue;
      items.add(link.key);
      out.push({ ...link, from: pos + 1 + link.from, to: pos + 1 + link.to });
    }
    return false;
  });
  return out;
}

// Drawing -----------------------------------------------------------------------------------

/** Where a mention is drawn: an element in the page that the React layer fills. */
export interface LinkSlot {
  id: number;
  element: HTMLElement;
  item: ItemRef;
  label: string | null;
}

/**
 * What the page's plugin and its React layer share: the items found (to look up), and the slots
 * drawn (to fill). The plugin writes it; React reads it (useSyncExternalStore).
 */
export class SmartLinkStore {
  #listeners = new Set<() => void>();
  #items: readonly ItemRef[] = [];
  #itemKeys = "";
  #slots: readonly LinkSlot[] = [];
  #next = 0;

  subscribe = (listener: () => void) => {
    this.#listeners.add(listener);
    return () => this.#listeners.delete(listener);
  };
  items = () => this.#items;
  slots = () => this.#slots;

  #changed() {
    for (const listener of this.#listeners) listener();
  }

  setItems(links: readonly SmartLink[]) {
    const items = new Map(links.map((link) => [link.key, link.item]));
    const keys = [...items.keys()].join("\n");
    if (keys === this.#itemKeys) return;
    this.#itemKeys = keys;
    this.#items = [...items.values()];
    this.#changed();
  }

  /** A new slot for a link, for its widget's `toDOM`. */
  open(link: SmartLink): HTMLElement {
    const element = document.createElement("span");
    element.className = "page-smart-link";
    this.#slots = [...this.#slots, { id: this.#next++, element, item: link.item, label: link.label }];
    this.#changed();
    return element;
  }

  close(element: Node) {
    const slots = this.#slots.filter((slot) => slot.element !== element);
    if (slots.length === this.#slots.length) return;
    this.#slots = slots;
    this.#changed();
  }
}

export interface SmartLinkState {
  scope: LinkScope | null;
  links: readonly SmartLink[];
  /** The items that were read and can be drawn, by key. */
  ready: ReadonlySet<string>;
  /** The caret is in the page: what it touches shows as written. */
  editing: boolean;
  /** The drawn links' places, to tell when nothing changed. */
  shown: string;
  decorations: DecorationSet;
}

export const smartLinkKey = new PluginKey<SmartLinkState>("pageSmartLinks");

type SmartLinkMeta = { scope: LinkScope } | { ready: ReadonlySet<string> };

/** Tells the page what to look in, or which items were read. */
export function smartLinkMeta(tr: Transaction, meta: SmartLinkMeta): Transaction {
  return tr.setMeta(smartLinkKey, meta).setMeta("addToHistory", false);
}

/** Whether a link shows as written: the caret touches it, or the selection is all inside it (its address being edited). */
function touched(selection: Selection, link: SmartLink): boolean {
  return selection.from >= link.from && selection.to <= link.to;
}

function draw(state: Omit<SmartLinkState, "shown" | "decorations">, previous: SmartLinkState | null, editor: EditorState, docChanged: boolean, store: SmartLinkStore): SmartLinkState {
  const drawn = state.links.filter((link) => state.ready.has(link.key) && !(state.editing && touched(editor.selection, link)));
  const shown = drawn.map((link) => `${link.from}-${link.to}:${link.key}:${link.label ?? ""}`).join("\n");
  if (previous && !docChanged && previous.shown === shown) return { ...state, shown, decorations: previous.decorations };
  const decorations = drawn.flatMap((link) => [
    Decoration.widget(link.from, () => store.open(link), {
      key: `smart-link:${link.key}:${link.label ?? ""}`,
      side: -1,
      marks: [...link.marks],
      // Its clicks and drags are its own (a real link), never the editor's.
      stopEvent: () => true,
      ignoreSelection: true,
      destroy: (element) => store.close(element),
    }),
    Decoration.inline(link.from, link.to, { class: "page-smart-link-text" }),
  ]);
  return { ...state, shown, decorations: DecorationSet.create(editor.doc, decorations) };
}

export function smartLinkPlugin(store: SmartLinkStore, isEditable: () => boolean): Plugin<SmartLinkState> {
  return new Plugin<SmartLinkState>({
    key: smartLinkKey,
    state: {
      init: () => ({ scope: null, links: [], ready: new Set(), editing: false, shown: "", decorations: DecorationSet.empty }),
      apply(tr, value, _before, after) {
        const meta = tr.getMeta(smartLinkKey) as SmartLinkMeta | undefined;
        const focused = tr.getMeta("focus") !== undefined;
        const left = tr.getMeta("blur") !== undefined;
        if (!meta && !tr.docChanged && !tr.selectionSet && !focused && !left) return value;
        // A page only to read never shows a link as written. Leaving with a selection keeps it so:
        // the toolbar's link field takes the focus.
        const editing = focused ? isEditable() : left ? !after.selection.empty && value.editing : value.editing;
        const scope = meta && "scope" in meta ? meta.scope : value.scope;
        if (!scope) return editing === value.editing ? value : { ...value, editing };
        const links = tr.docChanged || scope !== value.scope ? findSmartLinks(after.doc, scope) : value.links;
        const ready = meta && "ready" in meta ? meta.ready : value.ready;
        return draw({ scope, links, ready, editing }, value, after, tr.docChanged, store);
      },
    },
    props: {
      decorations: (state) => smartLinkKey.getState(state)?.decorations,
    },
    view: () => ({
      update: (view) => {
        const links = smartLinkKey.getState(view.state)?.links;
        if (links) store.setItems(links);
      },
    }),
  });
}

export function smartLinkExtension(store: SmartLinkStore) {
  return Extension.create({
    name: "pageSmartLinks",
    addProseMirrorPlugins() {
      return [smartLinkPlugin(store, () => this.editor.isEditable)];
    },
  });
}
