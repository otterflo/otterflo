import { getSchema } from "@tiptap/core";
import { describe, expect, it } from "vitest";
import { pageExtensions, pageKit } from "../../page/extensions";
import { createPageMarked } from "../../page/markdown-model";
import { changeDecorations, changeExtensions } from "../change-marks";
import { pageChange } from "../page-change";

const schema = getSchema([...pageExtensions({ marked: createPageMarked() }), ...changeExtensions()]);

/** Every mark on the page: what it is on, and how. */
function marks(before: string, after: string) {
  const doc = schema.nodeFromJSON(pageChange(before, after, pageKit())!.doc);
  return changeDecorations(doc)
    .find()
    .map((mark) => {
      const { from, to, type } = mark as unknown as { from: number; to: number; type: { attrs: Record<string, string> } };
      const { attrs } = type;
      return `${attrs["data-change"] ?? attrs["data-line"] ?? "="} ${doc.textBetween(from, to, " ").trim()}${attrs.value ? ` (${attrs.value})` : ""}${attrs.style ? ` ${attrs.style}` : ""}`;
    });
}

describe("the marks of a change", () => {
  it("are on each item of a list that went or came whole", () => {
    expect(marks("# A\n\nStays.\n\n- One\n- Two\n  - Inside\n\n1. First", "# A\n\nStays.\n\n- [ ] Ask")).toEqual([
      "removed One --inset: 0px",
      "removed Two Inside --inset: 0px",
      "removed First --inset: 22px",
      "added Ask --inset: 0px",
    ]);
  });

  it("know how deep a block is, so that every sign stands in the margin", () => {
    expect(marks("- One\n  - Inside\n\n> Said.\n>\n> More.", "- One\n  - Inside\n  - Also\n\n> Said.")).toEqual(["added Also --inset: 22px", "removed More. --inset: 16px"]);
  });

  it("give each item of a numbered list the number it had or has", () => {
    expect(marks("1. One\n2. Two\n3. Three", "1. One\n2. Three")).toEqual(["= One (1)", "removed Two (2) --inset: 22px", "= Three (2)"]);
  });

  it("are on lines of code, but not on empty ones", () => {
    expect(marks("```ts\nconst a = 1;\nconst b = 2;\n```", "```ts\nconst a = 1;\n\nconst b = 3;\n```")).toEqual(["removed const b = 2;", "added const b = 3;"]);
  });
});
