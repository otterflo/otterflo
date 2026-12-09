import type { JSONContent } from "@tiptap/core";
import type { Node as PMNode } from "@tiptap/pm/model";
import { describe, expect, it } from "vitest";
import { createPageKit } from "../extensions";
import { createBaseline, escapeMarkdownText, PageSync, parsePage, serializePage, type PageSource } from "../markdown-model";

/*
 * The page editor's fidelity corpus (W64): for each file, opening it and changing nothing
 * reports nothing and writes the same bytes, and editing one block changes that block only.
 */

const kit = createPageKit();

const corpus: Record<string, string> = {
  "ATX headings": "# One\n\n## Two ##\n\n### Three\n\nBody text.\n",
  "setext headings": "Title\n=====\n\nSubtitle\n--------\n\nBody.\n",
  "nested lists": "- one\n  - one.a\n    - one.a.i\n- two\n\n* star one\n* star two\n",
  "ordered lists with a custom start": "1. first\n2. second\n   1. nested\n\n7) seven\n8) eight\n",
  "task lists": "- [ ] todo\n- [x] done\n  - [ ] nested todo\n\n* [X] star done\n",
  "tables with alignment": "| Left | Center | Right |\n| :--- | :----: | ----: |\n| a | b | c |\n| long cell | x | 1 |\n",
  "code fences": "```ts title=\"a.ts\"\nconst a = 1;\n```\n\n~~~python\nprint('x')\n~~~\n\n````md\n```\nnested\n```\n````\n\n    indented code\n",
  "blockquotes and GitHub alerts":
    "> A quote\n> over two lines\n\n> [!NOTE]\n> Useful information.\n\n> [!WARNING]\n> Be careful.\n>\n> Second paragraph.\n\n> [!TIP]\n> Tip text.\n",
  "emphasis with * and _": "Some *stars* and _underscores_, **strong** and __strong__, ~~strike~~ and `code`.\n\n***both*** and snake_case_word.\n",
  "hard breaks": "Two spaces  \nBackslash\\\nEnd.\n",
  "links, images and reference links":
    'A [link](https://example.com "Title"), an <https://auto.example>, a bare https://bare.example and ![alt](images/chart.png).\n\nA [reference][ref] and a [shortcut].\n\n[ref]: https://example.com/ref\n[shortcut]: https://example.com/short "Short"\n',
  "HTML blocks": "<details>\n<summary>More</summary>\n\nHidden **text**.\n\n</details>\n\nInline <kbd>Cmd</kbd> keys and <!-- a comment -->.\n\n<!--\nblock comment\n-->\n",
  footnotes: "A claim[^1] and another[^note].\n\n[^1]: The source.\n[^note]: A longer note\n    with a second line.\n",
  math: "Euler: $e^{i\\pi} + 1 = 0$.\n\n$$\n\\int_0^1 x\\,dx\n$$\n",
  "front matter": "---\ntitle: Spring launch\ntags: [plan, launch]\n---\n\n# Spring launch plan\n\nText.\n",
  CRLF: "# Title\r\n\r\nFirst paragraph.\r\n\r\n- a\r\n- b\r\n",
  "no trailing newline": "# Title\n\nLast line without newline",
  "plain characters": "Text with & ampersand, a < b > c, 5 * 3, AT&T.\n\n---\n\n***\n\nWiki [[Page Name]] link.\n",
  "extra blank lines": "# A\n\n\n\nB\n\n\n- c\n",
  "byte-order mark": "﻿# Title\n\nText.\n",
  "mixed bullets and to-dos": "- a\n- [ ] b\n- c\n\nAfter.\n",
};

interface Opened {
  sync: PageSync;
  source: PageSource;
  doc: PMNode;
}

function open(text: string): Opened {
  const sync = new PageSync(kit, text);
  const doc = kit.schema.nodeFromJSON(sync.content);
  expect(sync.settle(doc)).toBe(true);
  return { sync, source: sync.source, doc };
}

function serialize(source: PageSource, before: PMNode, after: PMNode): string {
  const baseline = createBaseline(source, before);
  expect(baseline).not.toBeNull();
  return serializePage(baseline!, after, kit);
}

/** Where each block sits in the text: [start, end). */
function blockRanges(source: PageSource): Array<[number, number]> {
  const ranges: Array<[number, number]> = [];
  let offset = source.head.length + source.leading.length;
  source.blocks.forEach((block, index) => {
    ranges.push([offset, offset + block.raw.length]);
    offset += block.raw.length + (source.gaps[index]?.length ?? 0);
  });
  return ranges;
}

function appendText(json: JSONContent, suffix: string): boolean {
  if (json.type === "text" && json.text) {
    json.text += suffix;
    return true;
  }
  for (const child of json.content ?? []) if (appendText(child, suffix)) return true;
  return false;
}

/** The document with " edited" added to the first text of top-level node `index`. */
function editNode(doc: PMNode, index: number): PMNode | null {
  const json = jsonOf(doc.child(index));
  if (!appendText(json, " edited")) return null;
  return doc.copy(doc.content.replaceChild(index, kit.schema.nodeFromJSON(json)));
}

/** A deep copy: ProseMirror's toJSON shares the node's attrs object. */
function jsonOf(node: PMNode): JSONContent {
  return structuredClone(node.toJSON()) as JSONContent;
}

function replaceNode(doc: PMNode, index: number, json: JSONContent): PMNode {
  return doc.copy(doc.content.replaceChild(index, kit.schema.nodeFromJSON(json)));
}

function topLevel(doc: PMNode): PMNode[] {
  const nodes: PMNode[] = [];
  doc.forEach((node) => nodes.push(node));
  return nodes;
}

function withNodes(doc: PMNode, nodes: Array<PMNode | JSONContent>): PMNode {
  return doc.type.create(
    doc.attrs,
    nodes.map((node) => ("type" in node && typeof node.type === "string" ? kit.schema.nodeFromJSON(node as JSONContent) : (node as PMNode))),
  );
}

describe("the page's Markdown fidelity corpus", () => {
  for (const [name, text] of Object.entries(corpus)) {
    describe(name, () => {
      it("opens without reporting a change", () => {
        const { sync, doc } = open(text);
        expect(sync.change(doc)).toBeNull();
      });

      it("writes back the same bytes when nothing changed", () => {
        const { source, doc } = open(text);
        expect(serialize(source, doc, doc)).toBe(text);
        // A structurally equal copy (as after an undo) is still untouched.
        expect(serialize(source, doc, kit.schema.nodeFromJSON(doc.toJSON()))).toBe(text);
      });

      it("changes only the edited block's bytes", () => {
        const { source, doc } = open(text);
        const ranges = blockRanges(source);
        let nodeIndex = 0;
        let edited = 0;
        source.blocks.forEach((block, b) => {
          const first = nodeIndex;
          nodeIndex += block.nodes.length;
          const after = editNode(doc, first);
          if (!after) return;
          edited++;
          const out = serialize(source, doc, after);
          const [start, end] = ranges[b]!;
          expect(out.slice(0, start), `bytes before block ${b}`).toBe(text.slice(0, start));
          const tail = text.slice(end);
          expect(out.slice(out.length - tail.length), `bytes after block ${b}`).toBe(tail);
          expect(out.slice(start, out.length - tail.length)).toContain("edited");
          // It still reads as the same blocks.
          expect(parsePage(out, kit).blocks.length, out).toBe(source.blocks.length);
        });
        expect(edited).toBeGreaterThan(0);
      });
    });
  }
});

describe("writing changed blocks", () => {
  it("ticks a checkbox by flipping only its mark", () => {
    const text = "* [ ] a\n* [x] b\n    * [ ] c\n";
    const { source, doc } = open(text);
    const json = jsonOf(doc.child(0));
    json.content![1]!.content![1]!.content![0]!.attrs!.checked = true;
    expect(serialize(source, doc, replaceNode(doc, 0, json))).toBe("* [ ] a\n* [x] b\n    * [x] c\n");
  });

  it("keeps untouched list items as written", () => {
    const { source, doc } = open("* one\n* two\n* three\n");
    expect(serialize(source, doc, editNode(doc, 0)!)).toBe("* one edited\n* two\n* three\n");
    const json = jsonOf(doc.child(0));
    appendText(json.content![1]!, " edited");
    expect(serialize(source, doc, replaceNode(doc, 0, json))).toBe("* one\n* two edited\n* three\n");
  });

  it("adds an item with the list's own marker and numbering", () => {
    const { source, doc } = open("3) a\n4) b\n");
    const json = jsonOf(doc.child(0));
    json.content!.push({ type: "listItem", content: [{ type: "paragraph", content: [{ type: "text", text: "c" }] }] });
    expect(serialize(source, doc, replaceNode(doc, 0, json))).toBe("3) a\n4) b\n5) c\n");
  });

  it("keeps untouched table rows, padding and all", () => {
    const text = "| a | b |\n|---|:-:|\n|  1 |2|\n| 3 | 4 |\n";
    const { source, doc } = open(text);
    const json = jsonOf(doc.child(0));
    appendText(json.content![2]!.content![1]!, " edited");
    expect(serialize(source, doc, replaceNode(doc, 0, json))).toBe("| a | b |\n|---|:-:|\n|  1 |2|\n| 3 | 4 edited |\n");
  });

  it("keeps the fence a code block was written with", () => {
    const { source, doc } = open("~~~~yaml\na: 1\n~~~~\n");
    expect(serialize(source, doc, editNode(doc, 0)!)).toBe("~~~~yaml\na: 1 edited\n~~~~\n");
  });

  it("keeps a callout a GitHub alert", () => {
    const { source, doc } = open("> [!WARNING]\n> Careful.\n");
    expect(serialize(source, doc, editNode(doc, 0)!)).toBe("> [!WARNING]\n> Careful. edited\n");
  });

  it("keeps inline HTML, footnotes, math and wiki links in an edited paragraph", () => {
    const { source, doc } = open("Text <b>bold</b>[^1] $x$ [[Wiki]] here.\n\n[^1]: Note.\n");
    expect(serialize(source, doc, editNode(doc, 0)!)).toBe("Text  edited<b>bold</b>[^1] $x$ [[Wiki]] here.\n\n[^1]: Note.\n");
  });

  it("keeps &, < and > as typed in an edited paragraph", () => {
    const { source, doc } = open("AT&T says a > b and c < d.\n");
    expect(serialize(source, doc, editNode(doc, 0)!)).toBe("AT&T says a > b and c < d. edited\n");
  });

  it("keeps CRLF line endings, in new text too", () => {
    const { source, doc } = open("# A\r\n\r\nB\r\n");
    expect(serialize(source, doc, editNode(doc, 1)!)).toBe("# A\r\n\r\nB edited\r\n");
    const added = withNodes(doc, [...topLevel(doc), { type: "bulletList", content: [item("x"), item("y")] }]);
    expect(serialize(source, doc, added)).toBe("# A\r\n\r\nB\r\n\r\n- x\r\n- y\r\n");
  });

  it("keeps a missing trailing newline missing", () => {
    const { source, doc } = open("# A\n\nB");
    expect(serialize(source, doc, editNode(doc, 1)!)).toBe("# A\n\nB edited");
  });

  it("keeps front matter byte for byte", () => {
    const text = "---\ntitle: x\n---\n# A\n";
    const { source, doc } = open(text);
    expect(source.frontMatter).toBe("title: x");
    expect(serialize(source, doc, editNode(doc, 0)!)).toBe("---\ntitle: x\n---\n# A edited\n");
  });

  it("inserts, deletes and moves blocks without touching the others", () => {
    const text = "# A\n\nB\n\n- c\n";
    const { source, doc } = open(text);
    const [a, b, c] = topLevel(doc) as [PMNode, PMNode, PMNode];
    const paragraph = { type: "paragraph", content: [{ type: "text", text: "New" }] };
    expect(serialize(source, doc, withNodes(doc, [a, paragraph, b, c]))).toBe("# A\n\nNew\n\nB\n\n- c\n");
    expect(serialize(source, doc, withNodes(doc, [a, c]))).toBe("# A\n\n- c\n");
    expect(serialize(source, doc, withNodes(doc, [b, a, c]))).toBe("B\n\n# A\n\n- c\n");
  });

  it("keeps the gap of a heading written right above its paragraph", () => {
    const { source, doc } = open("# A\nB\n");
    expect(serialize(source, doc, editNode(doc, 0)!)).toBe("# A edited\nB\n");
  });

  it("turns a paragraph into a heading", () => {
    const { source, doc } = open("A\n\nB\n");
    const heading = { type: "heading", attrs: { level: 2 }, content: [{ type: "text", text: "A" }] };
    expect(serialize(source, doc, replaceNode(doc, 0, heading))).toBe("## A\n\nB\n");
  });

  it("keeps a list tight when one item turns into a to-do", () => {
    const { source, doc } = open("Intro.\n\n- a\n- b\n- c\n\nAfter.\n");
    const [intro, , after] = topLevel(doc) as [PMNode, PMNode, PMNode];
    const bullets = { type: "bulletList", content: [item("a"), item("b")] };
    const todo = { type: "taskList", content: [{ type: "taskItem", attrs: { checked: false }, content: [{ type: "paragraph", content: [{ type: "text", text: "c" }] }] }] };
    expect(serialize(source, doc, withNodes(doc, [intro, bullets, todo, after]))).toBe("Intro.\n\n- a\n- b\n- [ ] c\n\nAfter.\n");
  });

  it("leaves empty paragraphs out", () => {
    const { source, doc } = open("A\n");
    expect(serialize(source, doc, withNodes(doc, [...topLevel(doc), { type: "paragraph" }]))).toBe("A\n");
  });

  it("starts an empty file with a trailing newline", () => {
    const { source, doc } = open("");
    const typed = withNodes(doc, [{ type: "paragraph", content: [{ type: "text", text: "Hello" }] }]);
    expect(serialize(source, doc, typed)).toBe("Hello\n");
  });

  it("writes a link whose text is its URL as a bare URL", () => {
    const { source, doc } = open("https://example.com/a_b and <https://example.com/x>.\n");
    const json = jsonOf(doc.child(0));
    appendText(json.content![json.content!.length - 1]!, " edited");
    expect(serialize(source, doc, replaceNode(doc, 0, json))).toBe("https://example.com/a_b and https://example.com/x. edited\n");
  });
});

describe("PageSync", () => {
  it("reports an edit once, and nothing for its echo", () => {
    const { sync, doc } = open("# A\n\nB\n");
    const after = editNode(doc, 1)!;
    expect(sync.change(after)).toBe("# A\n\nB edited\n");
    expect(sync.change(after)).toBeNull();
    expect(sync.isEcho("# A\n\nB edited\n")).toBe(true);
    // Undoing back to the original reports the original text.
    expect(sync.change(doc)).toBe("# A\n\nB\n");
  });

  it("starts over from text that changed outside", () => {
    const { sync } = open("# A\n");
    expect(sync.isEcho("# B\n")).toBe(false);
    sync.reload("# B\n");
    expect(sync.isEcho("# B\n")).toBe(true);
    const doc = kit.schema.nodeFromJSON(sync.content);
    expect(sync.settle(doc)).toBe(true);
    expect(sync.change(doc)).toBeNull();
  });
});

describe("source lines", () => {
  it("knows each block's lines, after front matter, and each item's", () => {
    const source = parsePage("---\na: 1\n---\n# T\n\n- x\n- y\n\n  more\n\n| h |\n| - |\n| r |\n", kit);
    expect(source.blocks.map((block) => [block.startLine, block.endLine])).toEqual([
      [4, 4],
      [6, 9],
      [11, 13],
    ]);
    expect(source.blocks[1]!.items!.spans.map((span) => [span.startLine, span.endLine])).toEqual([
      [6, 6],
      [7, 9],
    ]);
    expect(source.blocks[2]!.rows!.map((row) => row.startLine)).toEqual([11, 13]);
  });
});

describe("soft breaks", () => {
  const wrapped = "A long line, so this\n  folder wraps here.\n\n- An item that\n  wraps too\n\n> A quote\n> over two lines\n\n```\nline one\nline two\n```\n\nTwo spaces  \nstay a break.\n";

  it("read as a space in paragraphs, items and quotes; code keeps its lines; hard breaks stay", () => {
    const { doc } = open(wrapped);
    const [paragraph, list, quote, code, hard] = topLevel(doc);
    expect(paragraph!.textContent).toBe("A long line, so this folder wraps here.");
    expect(list!.textContent).toBe("An item that wraps too");
    expect(quote!.textContent).toBe("A quote over two lines");
    expect(code!.textContent).toBe("line one\nline two");
    expect(hard!.child(1).type.name).toBe("hardBreak");
  });

  it("keep the file's own line breaks until the block changes", () => {
    const { source, doc } = open(wrapped);
    expect(serialize(source, doc, doc)).toBe(wrapped);
    const edited = editNode(doc, 0)!;
    expect(serialize(source, doc, edited)).toBe(wrapped.replace("A long line, so this\n  folder wraps here.", "A long line, so this folder wraps here. edited"));
  });

  it("in a document loaded before they joined (a live room's saved one) still keep the file's bytes", () => {
    const { source, doc } = open(wrapped);
    const json = JSON.stringify(doc.toJSON()).replace("so this folder", "so this\\nfolder").replace("item that wraps", "item that\\nwraps");
    const older = kit.schema.nodeFromJSON(JSON.parse(json) as JSONContent);
    expect(older.textContent).toContain("so this\nfolder");
    expect(serialize(source, doc, older)).toBe(wrapped);
  });
});

describe("escapeMarkdownText", () => {
  it("escapes only what would read as syntax", () => {
    expect(escapeMarkdownText("a & b, AT&T, &amp; x", false)).toBe("a & b, AT&T, &amp;amp; x");
    expect(escapeMarkdownText("snake_case and _start", false)).toBe("snake_case and \\_start");
    expect(escapeMarkdownText("5 * 3 and *x*", false)).toBe("5 * 3 and \\*x\\*");
    expect(escapeMarkdownText("[x] <b> a < b", false)).toBe("\\[x\\] &lt;b> a < b");
    expect(escapeMarkdownText("# not a heading", true)).toBe("\\# not a heading");
    expect(escapeMarkdownText("1. not a list", true)).toBe("1\\. not a list");
    expect(escapeMarkdownText("> not a quote", false)).toBe("> not a quote");
  });
});

function item(text: string): JSONContent {
  return { type: "listItem", content: [{ type: "paragraph", content: [{ type: "text", text }] }] };
}
