import { Extension } from "@tiptap/core";
import { isChangeOrigin } from "@tiptap/extension-collaboration";
import type { Node as PMNode } from "@tiptap/pm/model";
import { Plugin, PluginKey, type EditorState, type Transaction } from "@tiptap/pm/state";
import { Decoration, DecorationSet } from "@tiptap/pm/view";
import { readMetadata } from "./model";

/*
 * A MEMORY.md as a page (contracts/memory.md, "In the editor"; the founder, 2026-12-08: "edit
 * them like a normal .md"). Each fact is a bullet; its metadata comment stays at the end of its
 * line, drawn as a chip (./comment-chip.tsx) and never as text; the header comment is never shown
 * and never lost. Plain ProseMirror, so the rules are tested without a DOM:
 *
 * - **At the end:** a fact's comment always ends its line, so typing at the end of a line goes
 *   before it and the fact keeps its id (the API reads the last comment on the line).
 * - **The header:** the `otterflo:memory` comment can't be deleted by a stray Backspace.
 * - **Deleting a fact forgets it:** a person's edit that takes a fact's line out (or its comment)
 *   doesn't happen in the page; the page asks the API to forget the fact instead, which takes the
 *   line out of the file with a tombstone, so "Recently forgotten · Restore" and the toast's Undo
 *   bring it back. The file comes back without the line.
 * - **Past:** the section under a "Past" heading is gray and folded under its heading.
 */

/** A fact's metadata comment: an inline HTML comment holding `id=m_…` or `id=h_…`. */
export function isFactComment(raw: string): boolean {
  return /^<!--/.test(raw) && /(?:^|\s)id=[mh]_[0-9a-z]+(?:\s|-->|$)/.test(raw);
}

/** The header comment Otterflo writes at the top of a memory file. */
export function isHeaderComment(raw: string): boolean {
  return /^<!--\s*otterflo:memory\b/.test(raw);
}

/** What an HTML comment in a page shows: nothing, or (a fact's, in a memory file) its chip. */
export function commentDisplay(raw: string, memoryFile: boolean): "hidden" | "chip" | "raw" {
  if (!raw.startsWith("<!--")) return "raw";
  return memoryFile && isFactComment(raw) ? "chip" : "hidden";
}

export interface FactLine {
  id: string;
  /** The fact's words: its line's text without the comment, trimmed. */
  text: string;
}

/** The facts with an id in a page, in order: each fact comment and its line's words. */
export function factLines(doc: PMNode): FactLine[] {
  const lines: FactLine[] = [];
  doc.descendants((node) => {
    if (node.type.name !== "paragraph") return true;
    const ids: string[] = [];
    let text = "";
    node.forEach((child) => {
      if (child.type.name === "rawInline" && isFactComment(String(child.attrs.raw))) {
        const id = readMetadata(String(child.attrs.raw)).id;
        if (id) ids.push(id);
      } else if (child.isText) text += child.text ?? "";
    });
    for (const id of ids) lines.push({ id, text: text.trim() });
    return false;
  });
  return lines;
}

/** The text a person reads on the page: every comment left out. */
export function visibleText(doc: PMNode): string {
  const parts: string[] = [];
  doc.descendants((node) => {
    if (node.type.name === "rawInline" || node.type.name === "rawBlock") {
      const raw = String(node.attrs.raw);
      if (raw.startsWith("<!--")) return false;
      parts.push(raw);
      return false;
    }
    if (node.isText) parts.push(node.text ?? "");
    else if (node.isBlock && parts.length) parts.push("\n");
    return true;
  });
  return parts.join("");
}

/** Whether a line holds two facts' comments: two lines joined into one. */
export function joinsFacts(doc: PMNode): boolean {
  let joined = false;
  doc.descendants((node) => {
    if (joined) return false;
    if (node.type.name !== "paragraph") return true;
    let count = 0;
    node.forEach((child) => {
      if (child.type.name === "rawInline" && isFactComment(String(child.attrs.raw))) count++;
    });
    if (count > 1) joined = true;
    return false;
  });
  return joined;
}

/**
 * The facts an edit takes out: in `before`, not in `after`, or with all their words deleted (the
 * comment alone left on the line).
 */
export function removedFacts(before: PMNode, after: PMNode): FactLine[] {
  const kept = new Map(factLines(after).map((line) => [line.id, line.text]));
  return factLines(before).filter((line) => !kept.has(line.id) || (line.text !== "" && kept.get(line.id) === ""));
}

function headerCount(doc: PMNode): number {
  let count = 0;
  doc.descendants((node) => {
    if (node.type.name === "rawBlock" && isHeaderComment(String(node.attrs.raw))) count++;
    return node.isBlock;
  });
  return count;
}

/** Whether a transaction is a person's edit here (not a reload, someone else's live edit, or the page's own fix-ups). */
function isPersonsEdit(tr: Transaction): boolean {
  if (!tr.docChanged) return false;
  if (tr.getMeta("addToHistory") === false) return false;
  if (tr.getMeta(memoryKey)) return false;
  return !isChangeOrigin(tr);
}

/**
 * The fix-up that keeps each fact's comment at the end of its line: a paragraph with text after
 * its fact comment gets the comment moved to the end (with one space before it).
 */
export function commentsToLineEnds(state: EditorState): Transaction | null {
  const moves: Array<{ from: number; to: number; end: number; node: PMNode }> = [];
  state.doc.descendants((node, pos) => {
    if (node.type.name !== "paragraph") return true;
    let offset = 0;
    let comment: { at: number; node: PMNode } | null = null;
    let after = "";
    node.forEach((child, childOffset) => {
      if (child.type.name === "rawInline" && isFactComment(String(child.attrs.raw))) {
        comment = { at: childOffset, node: child };
        after = "";
      } else if (comment) after += child.isText ? (child.text ?? "") : "x";
      offset = childOffset + child.nodeSize;
    });
    const found = comment as { at: number; node: PMNode } | null;
    if (found && after.trim()) {
      const start = pos + 1 + found.at;
      moves.push({ from: start, to: start + found.node.nodeSize, end: pos + 1 + offset, node: found.node });
    }
    return false;
  });
  if (!moves.length) return null;
  const tr = state.tr;
  // From the last paragraph up, so earlier positions stay right.
  for (const move of moves.reverse()) {
    tr.insert(move.end, [state.schema.text(" "), move.node]);
    tr.delete(move.from, move.to);
  }
  // A space left right before where the comment was, and the space doubled at the line's end, are fine: the API trims.
  return tr.setMeta(memoryKey, "ends").setMeta("addToHistory", false);
}

// Past --------------------------------------------------------------------------------------

interface PastRange {
  /** The heading's position. */
  heading: number;
  headingSize: number;
  /** The blocks under it: [from, to) positions of each top-level block. */
  blocks: Array<{ from: number; to: number }>;
  count: number;
}

/** The Past section: a heading (levels 1 to 3) reading "Past", and the blocks under it until a heading as high. */
export function pastSection(doc: PMNode): PastRange | null {
  let range: PastRange | null = null;
  let level = 0;
  doc.forEach((node, offset) => {
    if (node.type.name === "heading") {
      const nodeLevel = Number(node.attrs.level ?? 1);
      if (range && nodeLevel <= level) {
        level = -1;
        return;
      }
      if (!range && level === 0 && nodeLevel <= 3 && node.textContent.trim().toLowerCase() === "past") {
        range = { heading: offset, headingSize: node.nodeSize, blocks: [], count: 0 };
        level = nodeLevel;
        return;
      }
    }
    if (range && level > 0) {
      range.blocks.push({ from: offset, to: offset + node.nodeSize });
      if (node.type.name === "bulletList" || node.type.name === "orderedList" || node.type.name === "taskList") range.count += node.childCount;
      else if (node.type.name === "paragraph" && node.textContent.trim()) range.count += 1;
    }
  });
  return range;
}

function pastDecorations(doc: PMNode, folded: boolean, onToggle: () => void): DecorationSet {
  const range = pastSection(doc);
  if (!range) return DecorationSet.empty;
  const decorations: Decoration[] = [
    Decoration.node(range.heading, range.heading + range.headingSize, { class: `memory-past-heading${folded ? " is-folded" : ""}` }),
    Decoration.widget(
      range.heading + 1,
      () => {
        const button = document.createElement("button");
        button.type = "button";
        button.className = "memory-past-toggle";
        button.contentEditable = "false";
        button.setAttribute("aria-expanded", String(!folded));
        button.setAttribute("aria-label", folded ? "Show what used to be true" : "Fold Past");
        button.addEventListener("mousedown", (event) => {
          event.preventDefault();
          onToggle();
        });
        return button;
      },
      { side: -1, ignoreSelection: true, key: `past-toggle-${folded ? "folded" : "open"}` },
    ),
    Decoration.widget(
      range.heading + range.headingSize - 1,
      () => {
        const count = document.createElement("span");
        count.className = "memory-past-count";
        count.contentEditable = "false";
        count.textContent = String(range.count);
        return count;
      },
      { side: 1, ignoreSelection: true, key: `past-count-${range.count}` },
    ),
  ];
  for (const block of range.blocks) decorations.push(Decoration.node(block.from, block.to, { class: folded ? "memory-past-block is-folded" : "memory-past-block" }));
  return DecorationSet.create(doc, decorations);
}

// The extension -----------------------------------------------------------------------------

export const memoryKey = new PluginKey<{ folded: boolean }>("memoryFile");

export interface MemoryFileOptions {
  /** A person took facts out of the page: forget them through the API (the page keeps them till the file comes back). */
  onForget: (facts: FactLine[]) => void;
}

/** The plugins for one memory file's page. */
export function memoryFilePlugins(options: MemoryFileOptions): Plugin[] {
  // The fold's button dispatches through this page's view (decorations are made from state only).
  let toggle = () => {};
  return [
    new Plugin<{ folded: boolean }>({
      key: memoryKey,
      state: {
        init: () => ({ folded: true }),
        apply: (tr, value) => {
          const meta = tr.getMeta(memoryKey);
          return meta === "toggle" ? { folded: !value.folded } : value;
        },
      },
      filterTransaction(tr, state) {
        if (!isPersonsEdit(tr)) return true;
        // The header comment stays where it is, and two facts never become one line.
        if (headerCount(tr.doc) < headerCount(state.doc)) return false;
        if (joinsFacts(tr.doc) && !joinsFacts(state.doc)) return false;
        const gone = removedFacts(state.doc, tr.doc);
        if (!gone.length) return true;
        // Forgetting is the API's, so it leaves a tombstone and can be undone: the page waits for the file.
        queueMicrotask(() => options.onForget(gone));
        return false;
      },
      appendTransaction(transactions, _old, state) {
        if (!transactions.some((tr) => tr.docChanged)) return null;
        return commentsToLineEnds(state);
      },
      props: {
        decorations(state) {
          const folded = memoryKey.getState(state)?.folded ?? true;
          return pastDecorations(state.doc, folded, () => toggle());
        },
      },
      view(view) {
        toggle = () => view.dispatch(view.state.tr.setMeta(memoryKey, "toggle").setMeta("addToHistory", false));
        return { destroy: () => (toggle = () => {}) };
      },
    }),
  ];
}

/** The Tiptap extension for a memory file's page. */
export function memoryFileExtension(options: MemoryFileOptions) {
  return Extension.create({
    name: "memoryFile",
    addProseMirrorPlugins: () => memoryFilePlugins(options),
  });
}
