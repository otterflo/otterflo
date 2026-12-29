import { prosemirrorJSONToYXmlFragment, yXmlFragmentToProseMirrorRootNode } from "@tiptap/y-tiptap";
import { describe, expect, it } from "vitest";
import * as Y from "yjs";
import { createPageKit } from "@/features/files/editor/page/extensions";
import { applyBlocks } from "../apply-blocks";
import { PageText } from "../page-text";

const text = new PageText(createPageKit());
const schema = text.kit.schema;

function pageOf(content: string, extra?: (fragment: Y.XmlFragment) => void) {
  const doc = new Y.Doc();
  const fragment = doc.getXmlFragment("page");
  doc.transact(() => {
    prosemirrorJSONToYXmlFragment(schema, text.docOf(content).toJSON(), fragment);
    extra?.(fragment);
  });
  return { doc, fragment };
}

/** Each block's text, as the editor reads the document. */
function lines(fragment: Y.XmlFragment): string[] {
  const out: string[] = [];
  yXmlFragmentToProseMirrorRootNode(fragment, schema).forEach((block) => out.push(block.textContent));
  return out;
}

function apply(doc: Y.Doc, fragment: Y.XmlFragment, content: string): boolean {
  let done = false;
  doc.transact(() => {
    done = applyBlocks(doc, fragment, text.docOf(content), schema);
  });
  return done;
}

describe("putting a page into a live document block by block", () => {
  it("leaves the blocks that didn't change as they were, and edits a changed one in place", () => {
    const { doc, fragment } = pageOf("# Notes\n\nFirst line.\n\nSecond line.\n");
    const before = fragment.toArray();
    expect(apply(doc, fragment, "# Notes\n\nFirst line, reworded.\n\nSecond line.\n")).toBe(true);
    const after = fragment.toArray();
    expect(after).toEqual(before);
    expect(lines(fragment)).toEqual(["Notes", "First line, reworded.", "Second line."]);
  });

  it("adds a block beside a changed one without moving the changed one's text into it", () => {
    const { doc, fragment } = pageOf("# Notes\n\nFirst line.\n\nSecond line.\n");
    const first = fragment.get(1);
    apply(doc, fragment, "# Notes\n\nAn intro.\n\nFirst line, reworded.\n\nSecond line.\n");
    expect(lines(fragment)).toEqual(["Notes", "An intro.", "First line, reworded.", "Second line."]);
    expect(fragment.get(2)).toBe(first);
  });

  it("keeps empty lines, which the page's text can't hold", () => {
    const { doc, fragment } = pageOf("# Notes\n\nFirst line.\n", (page) => page.insert(2, [new Y.XmlElement("paragraph")]));
    const empty = fragment.get(2);
    apply(doc, fragment, "# Notes from Claude Code\n\nFirst line.\n");
    expect(lines(fragment)).toEqual(["Notes from Claude Code", "First line.", ""]);
    expect(fragment.get(2)).toBe(empty);
  });

  it("puts the first text of an empty page into its one line, where the cursor is, and not under it", () => {
    const { doc, fragment } = pageOf("");
    const line = fragment.get(0);
    expect(lines(fragment)).toEqual([""]);
    apply(doc, fragment, "Plan for the week.\n\nCall Riley.\n");
    expect(lines(fragment)).toEqual(["Plan for the week.", "Call Riley."]);
    expect(fragment.get(0)).toBe(line);

    // A page that starts with a title has no blank line above it either.
    const titled = pageOf("");
    apply(titled.doc, titled.fragment, "# Plan\n");
    expect(lines(titled.fragment)).toEqual(["Plan"]);
  });

  it("removes blocks the page no longer has and adds the ones it gained", () => {
    const { doc, fragment } = pageOf("# Notes\n\nOne.\n\nTwo.\n\nThree.\n");
    apply(doc, fragment, "# Notes\n\nThree.\n\n- a list item\n");
    expect(lines(fragment)).toEqual(["Notes", "Three.", "a list item"]);
    expect(text.fileText(yXmlFragmentToProseMirrorRootNode(fragment, schema), "# Notes\n\nOne.\n\nTwo.\n\nThree.\n", "whole")).toBe("# Notes\n\nThree.\n\n- a list item\n");
  });
});
