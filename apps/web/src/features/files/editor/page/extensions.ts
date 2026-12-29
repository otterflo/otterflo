import { Extension, Node, getSchema, mergeAttributes, type AnyExtension, type MarkdownToken, type MarkdownTokenizer, type NodeViewRenderer } from "@tiptap/core";
import { Bold } from "@tiptap/extension-bold";
import { CodeBlock } from "@tiptap/extension-code-block";
import { Image } from "@tiptap/extension-image";
import { Italic } from "@tiptap/extension-italic";
import { Link } from "@tiptap/extension-link";
import { TaskItem, TaskList } from "@tiptap/extension-list";
import { TableKit } from "@tiptap/extension-table";
import { Placeholder } from "@tiptap/extensions";
import { Markdown, MarkdownManager } from "@tiptap/markdown";
import type { Schema } from "@tiptap/pm/model";
import { StarterKit } from "@tiptap/starter-kit";
import type { Marked } from "marked";
import { createPageMarked, escapeMarkdownText, tuneMarkdownManager } from "./markdown-model";

/*
 * The page editor's schema (W64–W66): what a Markdown file can hold, and how each piece reads
 * from and writes back to Markdown. Everything here works without a DOM, so the fidelity tests
 * run in Node; the React layer (./page-editor.tsx) only adds node views.
 *
 * What the editor can't model survives as it was written:
 * - `rawBlock`: HTML blocks, footnote definitions, math blocks, link reference definitions and
 *   anything else unknown. A quiet read-only block that writes back its exact text.
 * - `rawInline`: inline HTML, footnote references, inline math and wiki links, as atoms.
 */

/** GitHub alerts (`> [!NOTE]`), the founder's default for callouts. */
export const CALLOUT_KINDS = ["note", "tip", "important", "warning", "caution"] as const;
export type CalloutKind = (typeof CALLOUT_KINDS)[number];

const ALERT_LINE = /^\[!(NOTE|TIP|IMPORTANT|WARNING|CAUTION)\][ \t]*(?:\n|$)/i;

/** Where a block-level construct may start: line starts only (marked probes `src.slice(1)`). */
function lineStart(pattern: RegExp): (src: string) => number {
  return (src) => {
    const match = pattern.exec(src);
    return match ? match.index + 1 : -1;
  };
}

/** `$$ … $$` on lines of their own. */
const mathBlockTokenizer: MarkdownTokenizer = {
  name: "mathBlock",
  level: "block",
  start: lineStart(/\n {0,3}\$\$/),
  tokenize(src) {
    const match = /^ {0,3}\$\$(?:[^\n]*?\$\$[ \t]*|[^\n]*\n[\s\S]*?\n {0,3}\$\$[ \t]*)(?:\n|$)/.exec(src);
    if (!match) return undefined;
    return { type: "rawBlock", kind: "math", raw: match[0], text: match[0] };
  },
};

/** `[^label]: text`, with its indented continuation lines. */
const footnoteTokenizer: MarkdownTokenizer = {
  name: "footnoteDefinition",
  level: "block",
  start: lineStart(/\n {0,3}\[\^[^\]\n]+\]:/),
  tokenize(src) {
    const first = /^ {0,3}\[\^[^\]\n]+\]:[^\n]*(?:\n|$)/.exec(src);
    if (!first) return undefined;
    let raw = first[0];
    let rest = src.slice(raw.length);
    for (;;) {
      const next = /^(?:[ \t]*\n)*(?: {2,}|\t)[^\n]*(?:\n|$)/.exec(rest);
      if (!next || next[0].length === 0) break;
      raw += next[0];
      rest = rest.slice(next[0].length);
    }
    return { type: "rawBlock", kind: "footnote", raw, text: raw };
  },
};

/** Inline HTML, footnote references, wiki links and inline math. */
const INLINE_RAW =
  /^(?:<!--[\s\S]*?-->|<\/?[A-Za-z][A-Za-z0-9-]*(?:\s[^<>]*)?\/?>|\[\^[^\]\s]+\]|\[\[[^\]\n]+\]\]|\$(?=[^\s$])(?:\\.|[^$\\\n])*?(?<=[^\s\\])\$(?!\d))/;
const INLINE_RAW_START = /[<[$]/g;

function inlineRawKind(raw: string): string {
  if (raw.startsWith("<")) return "html";
  if (raw.startsWith("[^")) return "footnote";
  if (raw.startsWith("[[")) return "wikilink";
  return "math";
}

const inlineRawTokenizer: MarkdownTokenizer = {
  name: "rawInline",
  level: "inline",
  start(src) {
    INLINE_RAW_START.lastIndex = 0;
    for (let match = INLINE_RAW_START.exec(src); match; match = INLINE_RAW_START.exec(src)) {
      if (INLINE_RAW.test(src.slice(match.index))) return match.index;
    }
    return -1;
  },
  tokenize(src) {
    const match = INLINE_RAW.exec(src);
    if (!match) return undefined;
    return { type: "rawInline", kind: inlineRawKind(match[0]), raw: match[0], text: match[0] };
  },
};

const trimNewlines = (text: string) => text.replace(/\n+$/, "");

export interface PageExtensionOptions {
  /** The editor's own marked instance (one per editor), shared with `@tiptap/markdown`. */
  marked: Marked;
  /** Node views from the React layer. Left out in tests. */
  views?: {
    codeBlock?: NodeViewRenderer;
    rawBlock?: NodeViewRenderer;
    rawInline?: NodeViewRenderer;
    image?: NodeViewRenderer;
  };
  /** The empty-block hint, for the editor; left out in tests. */
  placeholder?: (props: { node: { type: { name: string }; attrs: Record<string, unknown> }; pos: number }) => string;
  /**
   * A live page (contracts/live.md): the collaboration extension brings Yjs's undo, which undoes
   * only this person's changes, so StarterKit's own history is off.
   */
  collaboration?: boolean;
}

/** An opaque block: its exact Markdown, shown quietly, never rewritten. */
export const RawBlock = Node.create({
  name: "rawBlock",
  group: "block",
  atom: true,
  selectable: true,
  draggable: true,
  addAttributes() {
    return {
      raw: { default: "", rendered: false },
      kind: { default: "unknown", rendered: false },
    };
  },
  parseHTML() {
    return [
      {
        tag: "div[data-raw-block]",
        getAttrs: (element) => ({ raw: element.textContent ?? "", kind: element.getAttribute("data-raw-block") ?? "unknown" }),
      },
    ];
  },
  renderHTML({ node }) {
    return ["div", { "data-raw-block": String(node.attrs.kind) }, String(node.attrs.raw)];
  },
  markdownTokenName: "rawBlock",
  parseMarkdown: (token, helpers) =>
    helpers.createNode("rawBlock", { raw: trimNewlines(token.raw ?? ""), kind: (token.kind as string | undefined) ?? "unknown" }),
  renderMarkdown: (node) => String(node.attrs?.raw ?? ""),
  markdownTokenizer: mathBlockTokenizer,
});

/** An opaque inline atom: inline HTML, `[^1]`, `[[Page]]`, `$x$`. */
export const RawInline = Node.create({
  name: "rawInline",
  group: "inline",
  inline: true,
  atom: true,
  selectable: true,
  addAttributes() {
    return {
      raw: { default: "", rendered: false },
      kind: { default: "html", rendered: false },
    };
  },
  parseHTML() {
    return [
      {
        tag: "span[data-raw-inline]",
        getAttrs: (element) => ({ raw: element.textContent ?? "", kind: element.getAttribute("data-raw-inline") ?? "html" }),
      },
    ];
  },
  renderHTML({ node }) {
    return ["span", { "data-raw-inline": String(node.attrs.kind) }, String(node.attrs.raw)];
  },
  renderText: ({ node }) => String(node.attrs.raw),
  markdownTokenName: "rawInline",
  parseMarkdown: (token, helpers) =>
    helpers.createNode("rawInline", { raw: token.raw ?? "", kind: (token.kind as string | undefined) ?? "html" }),
  renderMarkdown: (node) => String(node.attrs?.raw ?? ""),
  markdownTokenizer: inlineRawTokenizer,
});

/** Footnote definitions become raw blocks; HTML tokens that reach the parser do too. */
const RawSyntax = Extension.create({
  name: "rawSyntax",
  markdownTokenName: "html",
  parseMarkdown: (token, helpers) => {
    const raw = token.raw ?? token.text ?? "";
    if (token.block) return helpers.createNode("rawBlock", { raw: trimNewlines(raw), kind: "html" });
    return helpers.createNode("rawInline", { raw, kind: "html" });
  },
  markdownTokenizer: footnoteTokenizer,
});

/** Link reference definitions (`[id]: https://…`) keep their place as raw blocks. */
const Definitions = Extension.create({
  name: "linkDefinitions",
  markdownTokenName: "def",
  parseMarkdown: (token, helpers) => helpers.createNode("rawBlock", { raw: trimNewlines(token.raw ?? ""), kind: "definition" }),
});

/** A GitHub alert: `> [!NOTE]` and its lines. */
export const Callout = Node.create<{ marked: Marked | null }>({
  name: "callout",
  group: "block",
  content: "block+",
  defining: true,
  // Before the blockquote, which takes every `>` the callout declines.
  priority: 150,
  addOptions() {
    return { marked: null };
  },
  addAttributes() {
    return {
      kind: {
        default: "note",
        parseHTML: (element) => element.getAttribute("data-callout") ?? "note",
        renderHTML: (attributes) => ({ "data-callout": String(attributes.kind) }),
      },
    };
  },
  parseHTML() {
    return [{ tag: "div[data-callout]" }];
  },
  renderHTML({ HTMLAttributes }) {
    return ["div", mergeAttributes(HTMLAttributes, { class: "page-callout" }), 0];
  },
  markdownTokenName: "blockquote",
  parseMarkdown(token, helpers) {
    const text = String(token.text ?? "");
    const match = ALERT_LINE.exec(text);
    if (!match) return [];
    const rest = text.slice(match[0].length);
    const tokens = rest.trim() && this.options.marked ? (this.options.marked.lexer(rest) as unknown as MarkdownToken[]) : [];
    const content = tokens.length ? (helpers.parseBlockChildren ?? helpers.parseChildren)(tokens) : [];
    return helpers.createNode("callout", { kind: match[1]!.toLowerCase() }, content.length ? content : [{ type: "paragraph" }]);
  },
  renderMarkdown(node, helpers) {
    const kind = String(node.attrs?.kind ?? "note").toUpperCase();
    const body = node.content?.length ? helpers.renderChildren(node.content, "\n\n") : "";
    const lines = [`[!${kind}]`, ...(body ? body.split("\n") : [])];
    return lines.map((line) => (line.trim() === "" ? ">" : `> ${line}`)).join("\n");
  },
});

/** Code blocks keep their fence (``` or ~~~, and its length) and their whole info string. */
const PageCodeBlock = CodeBlock.extend({
  addAttributes() {
    return {
      ...this.parent?.(),
      fence: { default: null, rendered: false },
    };
  },
  parseMarkdown: (token, helpers) => {
    const fence = /^ {0,3}(`{3,}|~{3,})/.exec(token.raw ?? "")?.[1] ?? null;
    const text = String(token.text ?? "");
    return helpers.createNode("codeBlock", { language: token.lang || null, fence }, text ? [helpers.createTextNode(text)] : []);
  },
  renderMarkdown: (node) => {
    const text = (node.content ?? []).map((child) => child.text ?? "").join("");
    const original = typeof node.attrs?.fence === "string" ? node.attrs.fence : "```";
    const char = original.startsWith("~") ? "~" : "`";
    let length = Math.max(3, original.length);
    while (text.includes(char.repeat(length))) length++;
    const fence = char.repeat(length);
    const language = node.attrs?.language ? String(node.attrs.language) : "";
    return text ? `${fence}${language}\n${text}\n${fence}` : `${fence}${language}\n${fence}`;
  },
});

/** Bold and italic remember `__` / `_`, so an edited block keeps how its emphasis was written. */
const PageBold = Bold.extend({
  addAttributes() {
    return { delimiter: { default: null, rendered: false } };
  },
  parseMarkdown: (token, helpers) =>
    helpers.applyMark("bold", helpers.parseInline(token.tokens ?? []), token.raw?.startsWith("__") ? { delimiter: "_" } : undefined),
  renderMarkdown: (node, helpers) => {
    const delimiter = node.attrs?.delimiter === "_" ? "__" : "**";
    return `${delimiter}${helpers.renderChildren(node)}${delimiter}`;
  },
});

const PageItalic = Italic.extend({
  addAttributes() {
    return { delimiter: { default: null, rendered: false } };
  },
  parseMarkdown: (token, helpers) =>
    helpers.applyMark("italic", helpers.parseInline(token.tokens ?? []), token.raw?.startsWith("_") ? { delimiter: "_" } : undefined),
  renderMarkdown: (node, helpers) => {
    const delimiter = node.attrs?.delimiter === "_" ? "_" : "*";
    return `${delimiter}${helpers.renderChildren(node)}${delimiter}`;
  },
});

/** A URL that GFM turns into a link by itself, exactly as written. */
const BARE_URL = /^https?:\/\/[^\s<>()]*[^\s<>()?!.,:*_~'"]$/i;

/**
 * Links write `[text](url)`, except a link whose text is its URL: that one stays a bare URL (or
 * an `<autolink>`), the way people and agents write them.
 */
const PageLink = Link.extend({
  renderMarkdown: (node, helpers, context) => {
    const href = String(node.attrs?.href ?? "");
    const title = node.attrs?.title ? String(node.attrs.title) : "";
    const text = typeof context?.meta?.markText === "string" ? context.meta.markText : null;
    if (!title && text === href && escapeMarkdownText(href, false) === href) {
      if (BARE_URL.test(href)) return helpers.renderChildren(node);
      if (/^[a-z][a-z0-9+.-]{1,31}:[^\s<>]*$/i.test(href)) return `<${helpers.renderChildren(node)}>`;
    }
    const destination = /[\s()<>]/.test(href) ? `<${href.replace(/[<>]/g, encodeURIComponent)}>` : href;
    const label = helpers.renderChildren(node);
    return title ? `[${label}](${destination} "${title.replace(/"/g, '\\"')}")` : `[${label}](${destination})`;
  },
});

const SAFE_LINK = /^(?:https?:|mailto:|tel:|#|\/|\.{1,2}\/|[^:/?#]+(?:[/?#]|$))/i;

/** Every extension of the page, schema and Markdown. */
export function pageExtensions({ marked, views = {}, placeholder, collaboration = false }: PageExtensionOptions): AnyExtension[] {
  const withView = <T extends AnyExtension>(extension: T, view: NodeViewRenderer | undefined): T =>
    view ? (extension.extend({ addNodeView: () => view }) as T) : extension;

  const extensions: AnyExtension[] = [
    StarterKit.configure({
      bold: false,
      italic: false,
      codeBlock: false,
      underline: false,
      trailingNode: false,
      heading: { levels: [1, 2, 3, 4, 5, 6] },
      dropcursor: { width: 2, class: "page-dropcursor" },
      link: false,
      ...(collaboration ? { undoRedo: false as const } : {}),
    }),
    PageLink.configure({
      openOnClick: false,
      autolink: true,
      linkOnPaste: true,
      markdownLinks: true,
      enableClickSelection: false,
      HTMLAttributes: { target: null, rel: "noreferrer noopener", class: null },
      // Links keep their text either way; a `javascript:` one just never becomes a live link.
      isAllowedUri: (url) => SAFE_LINK.test(url.trim()),
    }),
    PageBold,
    PageItalic,
    withView(PageCodeBlock, views.codeBlock),
    TaskList,
    TaskItem.configure({ nested: true }),
    TableKit.configure({ table: { resizable: false, allowTableNodeSelection: true } }),
    withView(Image.configure({ inline: true, allowBase64: false }), views.image),
    Callout.configure({ marked }),
    withView(RawBlock, views.rawBlock),
    withView(RawInline, views.rawInline),
    RawSyntax,
    Definitions,
    Markdown.configure({ marked: marked as never, indentation: { style: "space", size: 2 } }),
  ];
  if (placeholder) {
    extensions.push(
      Placeholder.configure({
        placeholder: placeholder as never,
        showOnlyCurrent: true,
        includeChildren: false,
      }),
    );
  }
  return extensions;
}

/** The schema and Markdown manager without an editor. */
export function createPageKit(): { manager: MarkdownManager; schema: Schema } {
  const marked = createPageMarked();
  const extensions = pageExtensions({ marked });
  const manager = new MarkdownManager({ marked: marked as never, extensions });
  tuneMarkdownManager(manager);
  return { manager, schema: getSchema(extensions) };
}

let shared: ReturnType<typeof createPageKit> | null = null;

/** One parser and serializer for every page: they hold no state of their own. */
export const pageKit = () => (shared ??= createPageKit());
