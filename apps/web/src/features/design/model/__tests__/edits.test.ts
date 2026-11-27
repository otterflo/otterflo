import { applyOps, parseArtboard, sanitizeArtboard } from "@otterflo/design";
import { describe, expect, it } from "vitest";
import {
  applyEdit,
  canRedo,
  canUndo,
  isDirty,
  loadedEdits,
  nodeHtml,
  rebaseEdits,
  redoEdit,
  replaceHtml,
  savedEdits,
  undoEdit,
  type DesignEngine,
} from "../edits";

const ID = "k3f9x2ab";
const engine: DesignEngine = {
  applyOps: (html, ops) => applyOps(html, ops, { id: ID }),
  parseArtboard: (html) => parseArtboard(html, { id: ID }),
};

const BASE = sanitizeArtboard(
  `<div data-artboard data-oid="${ID}" data-name="Instagram post" data-x="0" data-y="0" style="width: 1080px; height: 1080px; display: flex; flex-direction: column;">
    <h1 data-oid="head01" data-name="Headline" style="font-size: 96px; color: #FFFFFF;">Plans that grow with you.</h1>
    <p data-oid="sub001" data-name="Subhead" style="font-size: 32px;">A calmer week.</p>
    <div data-oid="cta001" data-name="CTA" style="padding: 22px 44px;">Try it free</div>
  </div>`,
  { id: ID },
).html;

const order = (html: string) =>
  engine
    .parseArtboard(html)
    .root.children.filter((child) => child.type === "element")
    .map((child) => (child.type === "element" ? child.oid : ""));

const styleOf = (html: string, oid: string) => {
  const find = (node: ReturnType<typeof parseArtboard>["root"]): typeof node | null =>
    node.oid === oid ? node : node.children.map((child) => (child.type === "element" ? find(child) : null)).find(Boolean) ?? null;
  return find(engine.parseArtboard(html).root);
};

describe("an artboard's edits", () => {
  it("applies operations, waits to save them, and undoes and redoes them", () => {
    const start = loadedEdits(BASE, 1);
    expect(isDirty(start)).toBe(false);
    const { edits } = applyEdit(start, [{ op: "styles", oid: "head01", styles: { color: "var(--brand-color-green-300)" } }], engine);
    expect(styleOf(edits.html, "head01")?.styles.color).toBe("var(--brand-color-green-300)");
    expect(isDirty(edits)).toBe(true);
    expect(canUndo(edits)).toBe(true);

    const undone = undoEdit(edits, engine);
    expect(styleOf(undone.html, "head01")?.styles.color).toBe("#FFFFFF");
    expect(canRedo(undone)).toBe(true);
    // Undoing is an edit too: it saves.
    expect(undone.pending.length).toBe(2);

    const redone = redoEdit(undone, engine);
    expect(styleOf(redone.html, "head01")?.styles.color).toBe("var(--brand-color-green-300)");
  });

  it("removes a style it added when undone", () => {
    const { edits } = applyEdit(loadedEdits(BASE, 1), [{ op: "styles", oid: "sub001", styles: { opacity: "0.5" } }], engine);
    expect(styleOf(undoEdit(edits, engine).html, "sub001")?.styles.opacity).toBeUndefined();
  });

  it("makes no step for operations that change nothing", () => {
    const start = loadedEdits(BASE, 1);
    const outcome = applyEdit(start, [{ op: "styles", oid: "gone00", styles: { color: "red" } }], engine);
    expect(outcome.edits).toBe(start);
    expect(outcome.missing).toEqual(["gone00"]);
  });

  it("skips the root's own actions instead of failing", () => {
    const start = loadedEdits(BASE, 1);
    expect(applyEdit(start, [{ op: "delete", oids: [ID] }], engine).edits).toBe(start);
  });

  it("puts a deleted layer back where it was, with its oid", () => {
    const { edits } = applyEdit(loadedEdits(BASE, 1), [{ op: "delete", oids: ["sub001"] }], engine);
    expect(order(edits.html)).toEqual(["head01", "cta001"]);
    expect(order(undoEdit(edits, engine).html)).toEqual(["head01", "sub001", "cta001"]);
  });

  it("puts moved layers back in their order", () => {
    const { edits } = applyEdit(loadedEdits(BASE, 1), [{ op: "move", oids: ["cta001"], parent: ID, index: 0 }], engine);
    expect(order(edits.html)).toEqual(["cta001", "head01", "sub001"]);
    expect(order(undoEdit(edits, engine).html)).toEqual(["head01", "sub001", "cta001"]);
  });

  it("takes an inserted layer out on undo, and brings the same one back on redo", () => {
    const { edits, created } = applyEdit(loadedEdits(BASE, 1), [{ op: "insert", parent: ID, html: `<p data-name="Text">New</p>` }], engine);
    expect(created).toHaveLength(1);
    const undone = undoEdit(edits, engine);
    expect(order(undone.html)).toEqual(["head01", "sub001", "cta001"]);
    expect(order(redoEdit(undone, engine).html)).toEqual(["head01", "sub001", "cta001", created[0]]);
  });

  it("takes a copy out on undo", () => {
    const { edits, created } = applyEdit(loadedEdits(BASE, 1), [{ op: "duplicate", oids: ["head01"] }], engine);
    expect(order(edits.html)).toEqual(["head01", created[0], "sub001", "cta001"]);
    expect(order(undoEdit(edits, engine).html)).toEqual(["head01", "sub001", "cta001"]);
  });

  it("puts text and names back", () => {
    const { edits } = applyEdit(
      loadedEdits(BASE, 1),
      [
        { op: "text", oid: "head01", text: "Spring is here." },
        { op: "attrs", oid: "head01", attrs: { name: "Title" } },
      ],
      engine,
    );
    expect(styleOf(edits.html, "head01")?.name).toBe("Title");
    const undone = undoEdit(edits, engine);
    const node = styleOf(undone.html, "head01");
    expect(node?.name).toBe("Headline");
    expect(node?.children).toEqual([{ type: "text", text: "Plans that grow with you." }]);
  });

  it("moves an artboard back to where it was", () => {
    const { edits } = applyEdit(loadedEdits(BASE, 1), [{ op: "attrs", oid: ID, attrs: { x: 400, y: 120 } }], engine);
    expect(engine.parseArtboard(edits.html).x).toBe(400);
    expect(engine.parseArtboard(undoEdit(edits, engine).html).x).toBe(0);
  });

  it("undoes the HTML view's edits", () => {
    const next = sanitizeArtboard(BASE.replace("Try it free", "See what's new"), { id: ID }).html;
    const edited = replaceHtml(loadedEdits(BASE, 1), next);
    expect(edited.html).toContain("See what");
    expect(undoEdit(edited, engine).html).toBe(BASE);
  });
});

describe("saving and someone else's newer version", () => {
  it("keeps the edits typed while a save was on its way", () => {
    let edits = applyEdit(loadedEdits(BASE, 1), [{ op: "styles", oid: "head01", styles: { color: "#000000" } }], engine).edits;
    const sent = edits.pending.length;
    const savedHtml = edits.html;
    edits = applyEdit(edits, [{ op: "styles", oid: "sub001", styles: { color: "#000000" } }], engine).edits;
    const saved = savedEdits(edits, savedHtml, 2, sent);
    expect(saved.baseVersion).toBe(2);
    expect(saved.pending).toHaveLength(1);
    expect(isDirty(saved)).toBe(true);
  });

  it("applies unsaved edits again on top of the newer version", () => {
    const mine = applyEdit(loadedEdits(BASE, 1), [{ op: "styles", oid: "head01", styles: { color: "#000000" } }], engine).edits;
    const theirs = engine.applyOps(BASE, [{ op: "text", oid: "sub001", text: "Written by someone else." }]).html;
    const { edits, dropped } = rebaseEdits(mine, theirs, 2, engine);
    expect(dropped).toBe(0);
    expect(edits.baseVersion).toBe(2);
    expect(styleOf(edits.html, "head01")?.styles.color).toBe("#000000");
    expect(styleOf(edits.html, "sub001")?.children).toEqual([{ type: "text", text: "Written by someone else." }]);
  });

  it("drops edits whose layer is gone, and counts them", () => {
    const mine = applyEdit(loadedEdits(BASE, 1), [{ op: "styles", oid: "cta001", styles: { color: "#000000" } }], engine).edits;
    const theirs = engine.applyOps(BASE, [{ op: "delete", oids: ["cta001"] }]).html;
    const { edits, dropped } = rebaseEdits(mine, theirs, 3, engine);
    expect(dropped).toBe(1);
    expect(edits.pending).toEqual([]);
    expect(edits.html).toBe(theirs);
  });

  it("just takes the newer version when nothing is waiting", () => {
    const theirs = engine.applyOps(BASE, [{ op: "text", oid: "sub001", text: "Hi" }]).html;
    expect(rebaseEdits(loadedEdits(BASE, 1), theirs, 2, engine).edits.html).toBe(theirs);
  });
});

describe("a layer as HTML", () => {
  it("writes its oid, name, attributes, styles and text, escaped", () => {
    const tree = engine.parseArtboard(
      sanitizeArtboard(`<div data-artboard data-oid="${ID}"><p data-oid="p00001" data-name="A &quot;quote&quot;" style="color: #000;">1 &lt; 2 &amp; 3</p><img data-oid="i00001" src="../assets/acme-mark.png" alt="Acme"></div>`, { id: ID }).html,
    );
    const [p, img] = tree.root.children.filter((child) => child.type === "element");
    expect(p && p.type === "element" && nodeHtml(p)).toBe(`<p data-oid="p00001" data-name="A &quot;quote&quot;" style="color: #000;">1 &lt; 2 &amp; 3</p>`);
    expect(img && img.type === "element" && nodeHtml(img)).toBe(`<img data-oid="i00001" alt="Acme" src="../assets/acme-mark.png">`);
  });
});
