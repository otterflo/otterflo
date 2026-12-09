import type { Node as PMNode } from "@tiptap/pm/model";
import { EditorState, type Transaction } from "@tiptap/pm/state";
import { describe, expect, it } from "vitest";
import { createPageKit } from "@/features/files/editor/page/extensions";
import { PageSync } from "@/features/files/editor/page/markdown-model";
import { commentDisplay, factLines, memoryFilePlugins, pastSection, removedFacts, visibleText, type FactLine } from "../page-plugins";

/*
 * A MEMORY.md as a page (contracts/memory.md, "In the editor"; the founder, 2026-12-08): edited
 * like any .md, every untouched byte kept, facts' comments kept at their lines' ends and never in
 * the text people read, a fact taken out forgotten through the API, Past folded.
 */

const kit = createPageKit();

const FILE = `# What Otterflo remembers

<!-- otterflo:memory v1. One fact per line. Otterflo keeps the comment at the end of each line; change the words freely. Facts that changed move to Past. -->

- Launch day is December 29, 2026. <!-- id=m_7q2x9k4d1w since=2026-12-08 source=run:0193f2aa kind=date replaces=m_9d1x7e4t2b -->
- Dana Brooks reviews on Fridays; send her reviews by Thursday noon. <!-- id=m_8f3k2q9x0a since=2026-11-20 confirmedBy=user:u_51c kind=routine -->
- Paid social pushes Trail, billed yearly.

## Past

- Launch day is December 15, 2026. <!-- id=m_9d1x7e4t2b since=2026-11-02 until=2026-12-08 kind=date -->
`;

interface Page {
  sync: PageSync;
  state: EditorState;
  forgotten: FactLine[][];
}

function open(text = FILE): Page {
  const sync = new PageSync(kit, text);
  const doc = kit.schema.nodeFromJSON(sync.content);
  expect(sync.settle(doc)).toBe(true);
  const forgotten: FactLine[][] = [];
  const state = EditorState.create({ doc, plugins: memoryFilePlugins({ onForget: (facts) => forgotten.push(facts) }) });
  return { sync, state, forgotten };
}

/** A person's edit, through the plugins (filters and fix-ups), as the editor applies it. */
function edit(page: Page, make: (state: EditorState) => Transaction): Page {
  const { state } = page.state.applyTransaction(make(page.state));
  return { ...page, state };
}

/** The file the page writes now: null when it writes nothing. */
function written(page: Page): string | null {
  return page.sync.change(page.state.doc);
}

/** Where a paragraph holding `words` starts and ends (its content). */
function paragraphOf(doc: PMNode, words: string): { from: number; to: number; node: PMNode } {
  let found: { from: number; to: number; node: PMNode } | null = null;
  doc.descendants((node, pos) => {
    if (found) return false;
    if (node.type.name === "paragraph" && node.textContent.includes(words)) {
      found = { from: pos + 1, to: pos + node.nodeSize - 1, node };
      return false;
    }
    return true;
  });
  if (!found) throw new Error(`No paragraph with “${words}”`);
  return found;
}

/** The list item around a paragraph holding `words`. */
function itemOf(doc: PMNode, words: string): { from: number; to: number } {
  const paragraph = paragraphOf(doc, words);
  const $pos = doc.resolve(paragraph.from);
  for (let depth = $pos.depth; depth > 0; depth--) {
    if ($pos.node(depth).type.name === "listItem") return { from: $pos.before(depth), to: $pos.after(depth) };
  }
  throw new Error("Not in a list item");
}

describe("a memory file in the page editor", () => {
  it("writes nothing when nothing changed, and every byte round trips", () => {
    const page = open();
    expect(written(page)).toBeNull();
  });

  it("adds a fact as a plain bullet, the API adopts it later", () => {
    const page = edit(open(), (state) => {
      const last = itemOf(state.doc, "Paid social");
      const item = kit.schema.nodes.listItem!.create(null, kit.schema.nodes.paragraph!.create(null, kit.schema.text("Trail photos are shot in natural light.")));
      return state.tr.insert(last.to, item);
    });
    expect(written(page)).toBe(FILE.replace("- Paid social pushes Trail, billed yearly.\n", "- Paid social pushes Trail, billed yearly.\n- Trail photos are shot in natural light.\n"));
  });

  it("edits a fact's words and keeps its comment, so it keeps its id", () => {
    const page = edit(open(), (state) => {
      const line = paragraphOf(state.doc, "Launch day is December 29");
      const at = line.from + "Launch day is ".length;
      return state.tr.insertText("January 5, 2027.", at, at + "December 29, 2026.".length);
    });
    const text = written(page)!;
    expect(text).toContain("- Launch day is January 5, 2027. <!-- id=m_7q2x9k4d1w since=2026-12-08 source=run:0193f2aa kind=date replaces=m_9d1x7e4t2b -->\n");
    // Every other line as it was.
    expect(text.replace("January 5, 2027.", "December 29, 2026.")).toBe(FILE);
  });

  it("keeps the comment at the line's end when someone types after it", () => {
    const page = edit(open(), (state) => {
      const line = paragraphOf(state.doc, "Dana Brooks");
      return state.tr.insertText(" Or Monday.", line.to);
    });
    const line = written(page)!.split("\n").find((row) => row.includes("Dana Brooks"))!;
    expect(line.endsWith("<!-- id=m_8f3k2q9x0a since=2026-11-20 confirmedBy=user:u_51c kind=routine -->")).toBe(true);
    expect(line).toContain("Thursday noon.");
    expect(line).toContain("Or Monday.");
    expect(factLines(page.state.doc).find((fact) => fact.id === "m_8f3k2q9x0a")?.text).toMatch(/Or Monday\.$/);
  });

  it("forgets a deleted fact through the API instead of dropping its line", async () => {
    const page = edit(open(), (state) => {
      const item = itemOf(state.doc, "Dana Brooks");
      return state.tr.delete(item.from, item.to);
    });
    await Promise.resolve();
    expect(page.forgotten).toEqual([[{ id: "m_8f3k2q9x0a", text: "Dana Brooks reviews on Fridays; send her reviews by Thursday noon." }]]);
    // The page waits for the file to come back without the line.
    expect(written(page)).toBeNull();
  });

  it("forgets a fact whose words were all deleted", async () => {
    const page = edit(open(), (state) => {
      const line = paragraphOf(state.doc, "Launch day is December 29");
      return state.tr.delete(line.from, line.from + "Launch day is December 29, 2026. ".length);
    });
    await Promise.resolve();
    expect(page.forgotten[0]?.map((fact) => fact.id)).toEqual(["m_7q2x9k4d1w"]);
  });

  it("drops a plain line people typed like any line: it has no id yet", () => {
    const page = edit(open(), (state) => {
      const item = itemOf(state.doc, "Paid social");
      return state.tr.delete(item.from, item.to);
    });
    expect(page.forgotten).toEqual([]);
    expect(written(page)).toBe(FILE.replace("- Paid social pushes Trail, billed yearly.\n", ""));
  });

  it("keeps the header comment, and never joins two facts into one line", () => {
    const header = edit(open(), (state) => {
      let at = -1;
      state.doc.forEach((node, offset) => {
        if (node.type.name === "rawBlock") at = offset;
      });
      return state.tr.delete(at, at + state.doc.nodeAt(at)!.nodeSize);
    });
    expect(written(header)).toBeNull();
    const joined = edit(open(), (state) => {
      const first = paragraphOf(state.doc, "Launch day is December 29");
      const second = paragraphOf(state.doc, "Dana Brooks");
      return state.tr.replaceWith(first.to, second.to, state.doc.slice(second.from, second.to).content);
    });
    expect(written(joined)).toBeNull();
  });

  it("reads It changed (the API's write) back byte for byte", () => {
    const changed = FILE.replace(
      "- Launch day is December 29, 2026. <!-- id=m_7q2x9k4d1w since=2026-12-08 source=run:0193f2aa kind=date replaces=m_9d1x7e4t2b -->\n",
      "- Launch day is January 5, 2027. <!-- id=m_3k9w2q7x1z since=2026-12-09 confirmedBy=user:u_8d2 kind=date replaces=m_7q2x9k4d1w -->\n",
    ).replace("## Past\n\n", "## Past\n\n- Launch day is December 29, 2026. <!-- id=m_7q2x9k4d1w since=2026-12-08 until=2026-12-09 source=run:0193f2aa kind=date replaces=m_9d1x7e4t2b -->\n");
    const page = open(changed);
    expect(written(page)).toBeNull();
    expect(pastSection(page.state.doc)?.count).toBe(2);
  });

  it("never shows a comment as text", () => {
    const page = open();
    const text = visibleText(page.state.doc);
    expect(text).not.toContain("<!--");
    expect(text).not.toContain("otterflo:memory");
    expect(text).toContain("Launch day is December 29, 2026.");
    expect(commentDisplay("<!-- id=m_7q2x9k4d1w since=2026-12-08 -->", true)).toBe("chip");
    expect(commentDisplay("<!-- id=m_7q2x9k4d1w since=2026-12-08 -->", false)).toBe("hidden");
    expect(commentDisplay("<!-- otterflo:memory v1. -->", true)).toBe("hidden");
    expect(commentDisplay("<kbd>", true)).toBe("raw");
  });

  it("finds Past and what's under it, to fold and gray", () => {
    const range = pastSection(open().state.doc)!;
    expect(range.count).toBe(1);
    expect(range.blocks).toHaveLength(1);
  });

  it("tells which facts an edit took out", () => {
    const before = open().state.doc;
    const after = edit(open(), (state) => state.tr).state.doc;
    expect(removedFacts(before, after)).toEqual([]);
  });
});
