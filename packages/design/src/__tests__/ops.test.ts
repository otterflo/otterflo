import { describe, expect, it } from "vitest";
import { applyOps, DesignOpError } from "../ops.js";
import { parseArtboard, sanitizeArtboard } from "../sanitize.js";
import { serializeArtboard } from "../serialize.js";
import type { DesignOp, ParsedNode } from "../types.js";

const ARTBOARD = [
  '<div data-artboard data-oid="k3f9x2ab" data-name="Post" data-preset="instagram-post" data-x="0" data-y="0" style="width: 1080px; height: 1080px;">',
  '<div data-oid="hdr001" data-name="Header" style="display: flex; gap: 12px;">',
  '<img data-oid="logo01" data-name="Logo" src="../assets/logo.svg" alt="Fernway">',
  '<p data-oid="date01" data-name="Date">March 17</p>',
  "</div>",
  '<h1 data-oid="head01" data-name="Headline" style="font-size: 96px; color: var(--brand-primary);">Plans that <em data-oid="em0001">grow</em> with you.</h1>',
  '<div data-oid="cta001" data-name="CTA" style="padding: 22px 44px; border-radius: 9999px;">Try it free</div>',
  "</div>",
].join("");

const find = (html: string, oid: string): ParsedNode | null => {
  const walk = (node: ParsedNode): ParsedNode | null => {
    if (node.oid === oid) return node;
    for (const child of node.children) {
      if (child.type !== "element") continue;
      const found = walk(child);
      if (found) return found;
    }
    return null;
  };
  return walk(parseArtboard(html).root);
};
const childOids = (html: string, oid: string) => find(html, oid)!.children.flatMap((c) => (c.type === "element" ? [c.oid] : []));

describe("serializing", () => {
  it("writes attributes in the fixed order, each element with children on its own line, and text on one line", () => {
    const html = sanitizeArtboard(
      '<div style="width: 10px;" data-y="2" data-x="1" data-preset="story" data-name="A" data-oid="aaaaaaaa" data-artboard>' +
        '<img alt="x" style="width: 1px;" src="assets/a.png" data-name="I" data-oid="i00001">' +
        '<div data-bind="b00001" data-oid="f00001"><p data-oid="p00001">One <b data-oid="b00002">two</b></p></div></div>',
    ).html;
    expect(html).toBe(
      [
        '<div data-artboard data-oid="aaaaaaaa" data-name="A" data-preset="story" data-x="1" data-y="2" style="width: 10px;">',
        '  <img data-oid="i00001" data-name="I" alt="x" src="../assets/a.png" style="width: 1px;">',
        '  <div data-oid="f00001" data-bind="b00001">',
        '    <p data-oid="p00001">One <b data-oid="b00002">two</b></p>',
        "  </div>",
        "</div>",
        "",
      ].join("\n"),
    );
  });

  it("round-trips: serialize(parse(serialize(x))) equals serialize(x)", () => {
    const samples = [
      ARTBOARD,
      '<div data-artboard><p>Hello&nbsp;<strong>you</strong> &amp; &lt;them&gt;</p><p><b>a</b> <i>b</i></p><svg viewBox="0 0 2 2"><g><rect width="1" height="1"></rect></g><text x="0">Hi <tspan>there</tspan></text></svg></div>',
      '<div data-artboard><table><tr><td>a</td><td colspan="2">b</td></tr></table><ul><li>one</li><li>two</li></ul></div>',
      '<div data-artboard>loose text <div>block</div> more</div>',
      '<div data-artboard data-name="Quote &quot;x&quot;"><p style="font-family: &quot;DM Sans&quot;;">“Curly” quotes, émoji 🌿</p></div>',
      '<div data-artboard><p>a<div>b</div></p></div>',
      "<h1>No root at all</h1>",
    ];
    for (const sample of samples) {
      const once = serializeArtboard(parseArtboard(sample));
      expect(serializeArtboard(parseArtboard(once)), sample).toBe(once);
      expect(sanitizeArtboard(once).html, sample).toBe(once);
    }
  });
});

describe("applyOps", () => {
  it("inserts sanitized HTML with fresh ids, at an index among the parent's elements", () => {
    const result = applyOps(ARTBOARD, [{ op: "insert", parent: "hdr001", index: 1, html: '<span data-name="Dot" style="width: 8px;" onclick="x()"></span><script>x</script>' }]);
    expect(result.created).toHaveLength(1);
    expect(result.created[0]).toMatch(/^[a-z0-9]{6}$/);
    expect(childOids(result.html, "hdr001")).toEqual(["logo01", result.created[0], "date01"]);
    expect(result.removed).toEqual([
      { what: "attribute", name: "onclick", oid: result.created[0] },
      { what: "element", name: "script" },
    ]);
    expect(result.missing).toEqual([]);
  });

  it("inserts at the end by default, and gives an oid already in the artboard a new one", () => {
    const result = applyOps(ARTBOARD, [{ op: "insert", parent: "k3f9x2ab", html: '<div data-oid="head01">copy</div><div data-oid="new001">new</div>' }]);
    expect(result.created[0]).not.toBe("head01");
    expect(result.created[1]).toBe("new001");
    expect(childOids(result.html, "k3f9x2ab")).toEqual(["hdr001", "head01", "cta001", ...result.created]);
  });

  it("replaces an element; one element in place of one keeps its oid", () => {
    const one = applyOps(ARTBOARD, [{ op: "replace", oid: "head01", html: '<h2 style="font-size: 64px;">Grow with us</h2>' }]);
    expect(find(one.html, "head01")).toMatchObject({ tag: "h2", styles: { "font-size": "64px" } });
    expect(one.created).toEqual(["head01"]);
    const two = applyOps(ARTBOARD, [{ op: "replace", oid: "head01", html: "<h2>A</h2><p>B</p>" }]);
    expect(find(two.html, "head01")).toBeNull();
    expect(two.created).toHaveLength(2);
  });

  it("sets and removes styles, checking each declaration, camelCase or kebab-case", () => {
    const result = applyOps(ARTBOARD, [
      { op: "styles", oid: "head01", styles: { fontSize: "64px", color: null, "background-color": "var(--brand-accent)", position: "fixed", "--x": "1", backgroundImage: "url(https://x.example/a.png)" } },
    ]);
    expect(find(result.html, "head01")!.styles).toEqual({ "font-size": "64px", "background-color": "var(--brand-accent)" });
    expect(result.removed).toEqual([
      { what: "style", name: "position", oid: "head01" },
      { what: "style", name: "--x", oid: "head01" },
      { what: "url", name: "https://x.example/a.png", oid: "head01" },
    ]);
  });

  it("sets text, as text", () => {
    const result = applyOps(ARTBOARD, [{ op: "text", oid: "head01", text: "Grow <script>x</script> & thrive" }]);
    expect(result.html).toContain('style="font-size: 96px; color: var(--brand-primary);">Grow &lt;script&gt;x&lt;/script&gt; &amp; thrive</h1>');
  });

  it("sets attributes: name and bind anywhere but the root's bind, x, y and preset on the root, alt and src on images", () => {
    const result = applyOps(ARTBOARD, [
      { op: "attrs", oid: "k3f9x2ab", attrs: { name: "Variant A", x: 1200.4, y: -80, preset: null, bind: "abc123" } },
      { op: "attrs", oid: "cta001", attrs: { name: "Button", bind: "rv7k2m", x: 5 } },
      { op: "attrs", oid: "logo01", attrs: { alt: "Fernway logo", src: "assets/mark.svg" } },
      { op: "attrs", oid: "date01", attrs: { src: "../assets/x.png", name: null } },
      { op: "attrs", oid: "logo01", attrs: { src: "https://x.example/x.png" } },
    ]);
    const tree = parseArtboard(result.html);
    expect(tree).toMatchObject({ name: "Variant A", x: 1200, y: -80, preset: null });
    expect(find(result.html, "cta001")).toMatchObject({ name: "Button", bind: "rv7k2m" });
    expect(find(result.html, "logo01")!.attrs).toEqual({ alt: "Fernway logo", src: "../assets/mark.svg" });
    expect(find(result.html, "date01")!.name).toBeNull();
    expect(result.removed).toEqual([
      { what: "attribute", name: "data-bind", oid: "k3f9x2ab" },
      { what: "attribute", name: "data-x", oid: "cta001" },
      { what: "attribute", name: "src", oid: "date01" },
      { what: "url", name: "https://x.example/x.png", oid: "logo01" },
    ]);
  });

  it("deletes elements, and reports oids that weren't there", () => {
    const result = applyOps(ARTBOARD, [{ op: "delete", oids: ["hdr001", "logo01", "nope01"] }]);
    expect(find(result.html, "hdr001")).toBeNull();
    expect(find(result.html, "logo01")).toBeNull();
    expect(result.missing).toEqual(["nope01"]);
  });

  it("moves elements in order, and never into themselves", () => {
    const result = applyOps(ARTBOARD, [{ op: "move", oids: ["cta001", "head01"], parent: "hdr001", index: 0 }]);
    expect(childOids(result.html, "hdr001")).toEqual(["cta001", "head01", "logo01", "date01"]);
    expect(childOids(result.html, "k3f9x2ab")).toEqual(["hdr001"]);
    const inside = applyOps(ARTBOARD, [{ op: "move", oids: ["hdr001"], parent: "date01" }]);
    expect(inside.missing).toEqual(["hdr001"]);
    expect(childOids(inside.html, "k3f9x2ab")).toEqual(["hdr001", "head01", "cta001"]);
  });

  it("duplicates elements right after their originals, with new oids inside too", () => {
    const result = applyOps(ARTBOARD, [{ op: "duplicate", oids: ["hdr001"] }]);
    const top = childOids(result.html, "k3f9x2ab");
    expect(top).toHaveLength(4);
    expect(top[0]).toBe("hdr001");
    expect(result.created).toHaveLength(3);
    expect(result.created[0]).toBe(top[1]);
    expect(childOids(result.html, top[1]!)).toEqual(result.created.slice(1));
    expect(find(result.html, top[1]!)!.name).toBe("Header");
  });

  it("refuses to delete, move, replace or duplicate the root", () => {
    const ops: DesignOp[] = [
      { op: "delete", oids: ["k3f9x2ab"] },
      { op: "move", oids: ["k3f9x2ab"], parent: "hdr001" },
      { op: "replace", oid: "k3f9x2ab", html: "<div></div>" },
      { op: "duplicate", oids: ["k3f9x2ab"] },
    ];
    for (const op of ops) {
      expect(() => applyOps(ARTBOARD, [op]), op.op).toThrow(DesignOpError);
    }
  });

  it("applies the same list again on a newer version, skipping what is gone", () => {
    const ops: DesignOp[] = [
      { op: "styles", oid: "head01", styles: { color: "#FFFFFF" } },
      { op: "text", oid: "date01", text: "March 18" },
    ];
    const newer = applyOps(ARTBOARD, [{ op: "delete", oids: ["date01"] }]).html;
    const result = applyOps(newer, ops);
    expect(find(result.html, "head01")!.styles.color).toBe("#FFFFFF");
    expect(result.missing).toEqual(["date01"]);
  });

  it("answers canonical HTML: what a reader parses, sanitized", () => {
    const result = applyOps(ARTBOARD, [{ op: "insert", parent: "head01", html: "<div>block in a heading</div>" }]);
    expect(sanitizeArtboard(result.html).html).toBe(result.html);
    expect(result.html.endsWith("</div>\n")).toBe(true);
  });
});
