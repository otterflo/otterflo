import { describe, expect, it } from "vitest";
import { parseArtboard, sanitizeArtboard } from "../sanitize.js";

const ROOT = '<div data-artboard data-oid="k3f9x2ab" data-name="Post" data-x="0" data-y="0" style="width: 1080px; height: 1080px;">';
const wrap = (inner: string) => `${ROOT}${inner}</div>`;
const clean = (inner: string) => sanitizeArtboard(wrap(inner));
/** The kept HTML without the root, for short assertions. */
const inner = (inner: string) => clean(inner).html.replace(/^<div data-artboard[^>]*>/, "").replace(/<\/div>\n$/, "");

describe("sanitizeArtboard: elements", () => {
  it("drops script, style and the rest with everything inside them, and reports each", () => {
    const { html, removed } = clean(
      '<script>alert(1)</script><style>* { color: red }</style><iframe src="https://x.example"></iframe><object data="x"></object>' +
        '<embed src="x"><form><input value="x"><textarea>t</textarea><select><option>o</option></select></form>' +
        '<video src="a.mp4"></video><audio></audio><canvas></canvas><template><p>hidden</p></template><noscript><p>n</p></noscript>' +
        '<link rel="stylesheet" href="x.css"><meta http-equiv="refresh" content="0"><base href="https://x.example/"><math><mi>x</mi></math>',
    );
    expect(html).not.toMatch(/script|style>|iframe|object|embed|form|input|textarea|select|option|video|audio|canvas|template|hidden|noscript|link|meta|base|math/i);
    const names = removed.filter((r) => r.what === "element").map((r) => r.name);
    for (const tag of ["script", "style", "iframe", "object", "embed", "form", "video", "audio", "canvas", "template", "noscript", "link", "meta", "base", "math"]) {
      expect(names, tag).toContain(tag);
    }
  });

  it("drops SVG use, foreignObject, image, animate and set, and keeps the shapes", () => {
    const { html, removed } = clean(
      '<svg data-oid="v1v1v1" viewBox="0 0 10 10" xmlns="http://www.w3.org/2000/svg">' +
        '<use href="#a"></use><foreignObject><div>html in svg</div></foreignObject><image href="x.png"></image>' +
        '<rect width="10" height="10"><animate attributeName="x" to="5"></animate><set attributeName="fill" to="red"></set></rect>' +
        '<animateMotion></animateMotion><animateTransform></animateTransform><path d="M0 0L10 10" fill="#4338CA"></path></svg>',
    );
    expect(html).toContain('<svg data-oid="v1v1v1" viewBox="0 0 10 10" xmlns="http://www.w3.org/2000/svg">');
    expect(html).toContain('<path data-oid="');
    expect(html).toContain('d="M0 0L10 10" fill="#4338CA"');
    expect(html).not.toMatch(/<use|foreignObject|html in svg|<image|animate|<set/i);
    expect(removed.map((r) => r.name)).toEqual(expect.arrayContaining(["use", "foreignObject", "image", "animate", "set", "animateMotion", "animateTransform"]));
  });

  it("keeps a rect's and a mask's width and height, which draw them", () => {
    const { html, removed } = clean(
      '<svg data-oid="v1v1v1" viewBox="0 0 100 40" width="100" height="40">' +
        '<mask id="m1" x="0" y="0" width="100" height="40"><rect data-oid="r0r0r0" width="100%" height="40" fill="#fff"></rect></mask>' +
        '<rect data-oid="r1r1r1" x="4" y="4" width="92" height="32" rx="8" fill="#4338CA"></rect>' +
        '<circle data-oid="c1c1c1" r="4" width="9" height="9"></circle><rect data-oid="r2r2r2" width="calc(1px)" height="10"></rect></svg>',
    );
    expect(html).toContain('<rect data-oid="r1r1r1" fill="#4338CA" height="32" rx="8" width="92" x="4" y="4"></rect>');
    expect(html).toContain('height="40" id="m1" width="100" x="0" y="0"');
    expect(html).toContain('<rect data-oid="r0r0r0" fill="#fff" height="40" width="100%"></rect>');
    // A circle is drawn by its radius: width and height mean nothing there. A size that isn't a number goes.
    expect(html).toContain('<circle data-oid="c1c1c1" r="4"></circle>');
    expect(html).toContain('<rect data-oid="r2r2r2" height="10"></rect>');
    expect(removed).toEqual(expect.arrayContaining([
      { what: "attribute", name: "width", oid: "c1c1c1" },
      { what: "attribute", name: "width", oid: "r2r2r2" },
    ]));
  });

  it("drops a dropped element nested in a kept one, and keeps the rest of the kept one", () => {
    expect(inner('<section data-oid="s1s1s1"><h2 data-oid="h2h2h2">Title<script>x()</script></h2><p data-oid="p1p1p1">Body</p></section>')).toBe(
      '\n  <section data-oid="s1s1s1">\n    <h2 data-oid="h2h2h2">Title</h2>\n    <p data-oid="p1p1p1">Body</p>\n  </section>\n',
    );
  });

  it("replaces a, and any other element off the list, by its children", () => {
    const { html, removed } = clean('<p data-oid="p1p1p1">Read <a href="javascript:alert(1)" data-oid="a1a1a1">the <strong data-oid="s1s1s1">plan</strong></a>.</p><font>old</font><custom-el><span data-oid="c1c1c1">kept</span></custom-el>');
    expect(html).toContain('<p data-oid="p1p1p1">Read the <strong data-oid="s1s1s1">plan</strong>.</p>');
    expect(html).toContain("old");
    expect(html).toContain('<span data-oid="c1c1c1">kept</span>');
    expect(html).not.toContain("href");
    expect(html).not.toContain("<a");
    expect(removed).toEqual(expect.arrayContaining([{ what: "element", name: "a", oid: "a1a1a1" }, { what: "element", name: "font" }, { what: "element", name: "custom-el" }]));
  });

  it("drops comments", () => {
    expect(inner('<!-- a note --><p data-oid="p1p1p1">x<!-- inside --></p>')).toBe('\n  <p data-oid="p1p1p1">x</p>\n');
  });

  it("keeps one root: a second root and anything outside the root are dropped", () => {
    const { html, removed } = sanitizeArtboard(`<p>before</p>${wrap('<p data-oid="p1p1p1">in</p>')}<div data-artboard data-oid="zzzzzzzz"><p>second</p></div>text after<h1>after</h1>`);
    expect(html).not.toMatch(/before|second|after|zzzzzzzz/);
    expect(html.match(/data-artboard/g)).toHaveLength(1);
    expect(html).toContain('<p data-oid="p1p1p1">in</p>');
    expect(removed.filter((r) => r.what === "element").map((r) => r.name)).toEqual(["p", "div", "h1"]);
  });

  it("puts HTML with no root inside a new one, so nothing is lost", () => {
    const tree = parseArtboard("<h1>Hello</h1><p>World</p>", { id: "abcd1234" });
    expect(tree.id).toBe("abcd1234");
    expect(tree.root.children.map((c) => (c.type === "element" ? c.tag : c.type))).toEqual(["h1", "p"]);
    expect(parseArtboard("").root.children).toEqual([]);
  });
});

describe("sanitizeArtboard: attributes", () => {
  it("drops every on* handler, id and class outside SVG, href and srcset, and reports each", () => {
    const { html, removed } = clean(
      '<div data-oid="d1d1d1" onclick="x()" ONMOUSEOVER="y()" onload="z()" id="main" class="card" title="t" tabindex="0" data-foo="1">' +
        '<img data-oid="i1i1i1" src="../assets/a.png" srcset="b.png 2x" onerror="alert(1)" alt="A" width="100" height="50px"></div>',
    );
    expect(html).not.toMatch(/on[a-z]+=|id="main"|class=|title=|tabindex|data-foo|srcset/i);
    expect(html).toContain('<img data-oid="i1i1i1" alt="A" height="50px" src="../assets/a.png" width="100">');
    expect(removed.filter((r) => r.what === "attribute").map((r) => `${r.oid}:${r.name}`).sort()).toEqual(
      ["d1d1d1:onclick", "d1d1d1:onmouseover", "d1d1d1:onload", "d1d1d1:id", "d1d1d1:class", "d1d1d1:title", "d1d1d1:tabindex", "d1d1d1:data-foo", "i1i1i1:srcset", "i1i1i1:onerror"].sort(),
    );
  });

  it("keeps data-bind on elements but not on the root, and the root's own attributes only on the root", () => {
    const { html, removed } = sanitizeArtboard(
      '<div data-artboard data-oid="k3f9x2ab" data-bind="rv7k2m" data-preset="instagram-post" data-x="-40" data-y="12">' +
        '<div data-oid="g7h8i9" data-bind="rv7k2m" data-x="5" data-preset="x" data-artboard></div><div data-oid="b2b2b2" data-bind="BAD!"></div></div>',
    );
    expect(html).toMatch(/^<div data-artboard data-oid="k3f9x2ab" data-preset="instagram-post" data-x="-40" data-y="12">/);
    expect(html).toContain('<div data-oid="g7h8i9" data-bind="rv7k2m"></div>');
    expect(removed).toEqual(
      expect.arrayContaining([
        { what: "attribute", name: "data-bind", oid: "k3f9x2ab" },
        { what: "attribute", name: "data-x", oid: "g7h8i9" },
        { what: "attribute", name: "data-preset", oid: "g7h8i9" },
        { what: "attribute", name: "data-artboard", oid: "g7h8i9" },
        { what: "attribute", name: "data-bind", oid: "b2b2b2" },
      ]),
    );
  });

  it("keeps SVG presentation attributes and ids, and only url(#id) references", () => {
    const { html, removed } = clean(
      '<svg data-oid="v1v1v1" viewBox="0 0 10 10"><defs><linearGradient id="g1" gradientUnits="userSpaceOnUse"><stop offset="0" stop-color="#fff"></stop></linearGradient></defs>' +
        '<rect data-oid="r1r1r1" fill="url(#g1)" stroke="url(\'#g1\')" mask="url(https://x.example/m.svg#a)" clip-path="url(#c)" x="1" xlink:href="#a" onclick="x()"></rect>' +
        '<circle data-oid="c1c1c1" id="1bad" r="2" filter="url(#f)" fill="javascript:alert(1)"></circle></svg>',
    );
    expect(html).toContain('<linearGradient data-oid="');
    expect(html).toContain('gradientUnits="userSpaceOnUse" id="g1"');
    expect(html).toContain('<rect data-oid="r1r1r1" clip-path="url(#c)" fill="url(#g1)" stroke="url(#g1)" x="1"></rect>');
    expect(html).toContain('<circle data-oid="c1c1c1" r="2"></circle>');
    expect(removed).toEqual(
      expect.arrayContaining([
        { what: "url", name: "url(https://x.example/m.svg#a)", oid: "r1r1r1" },
        { what: "attribute", name: "xlink:href", oid: "r1r1r1" },
        { what: "attribute", name: "onclick", oid: "r1r1r1" },
        { what: "attribute", name: "id", oid: "c1c1c1" },
        { what: "attribute", name: "filter", oid: "c1c1c1" },
        { what: "attribute", name: "fill", oid: "c1c1c1" },
      ]),
    );
  });

  it("keeps colspan and rowspan on table cells only", () => {
    expect(inner('<table data-oid="t1t1t1"><tbody data-oid="b1b1b1"><tr data-oid="r1r1r1"><td data-oid="d1d1d1" colspan="2" rowspan="x">a</td></tr></tbody></table>')).toContain(
      '<td data-oid="d1d1d1" colspan="2">a</td>',
    );
  });
});

describe("sanitizeArtboard: URLs", () => {
  const src = (value: string) => clean(`<img data-oid="i1i1i1" src="${value}">`);

  it("keeps ../assets/<name>, and rewrites assets/<name> to it", () => {
    expect(src("../assets/logo.svg").html).toContain('src="../assets/logo.svg"');
    expect(src("assets/Acme Mark_2.png").html).toContain('src="../assets/Acme Mark_2.png"');
    expect(src("assets/My%20Logo.png").html).toContain('src="../assets/My Logo.png"');
  });

  it.each([
    "javascript:alert(1)",
    "JaVaScRiPt:alert(1)",
    "java&#x09;script:alert(1)",
    "java&#9;script:alert(1)",
    "&#106;avascript:alert(1)",
    " javascript:alert(1)",
    "\njavascript:alert(1)",
    "java\nscript:alert(1)",
    "https://evil.example/x.png",
    "http://evil.example/x.png",
    "//evil.example/x.png",
    "data:image/png;base64,AAAA",
    "data:image/svg+xml,<svg onload=alert(1)>",
    "blob:https://x.example/1",
    "file:///etc/passwd",
    "../assets/../secret.png",
    "../assets/a/b.png",
    "../assets/..png",
    "/assets/x.png",
    "../../assets/x.png",
  ])("drops src %j and reports the URL", (value) => {
    const { html, removed } = src(value.replace(/"/g, "&quot;"));
    expect(html).not.toContain("src=");
    expect(removed).toEqual([expect.objectContaining({ what: "url", oid: "i1i1i1" })]);
  });

  it("drops url() in styles unless it names an asset", () => {
    const style = (value: string) => clean(`<div data-oid="d1d1d1" style="${value}"></div>`);
    expect(style("background-image: url(assets/acme-mark.png)").html).toContain("style=\"background-image: url('../assets/acme-mark.png');\"");
    expect(style("background: url('../assets/acme-mark.png') center / cover").html).toContain("background: url('../assets/acme-mark.png') center / cover;");
    for (const value of [
      "background: url(http://evil.example/x.png)",
      "background-image: url('https://evil.example/x.png')",
      "background: url(//evil.example/x.png)",
      "background: url(data:image/png;base64,AAAA)",
      "background: url(javascript:alert(1))",
      "background: url(  java\tscript:alert(1))",
      "background: url (../assets/x.png)",
    ]) {
      const { removed } = style(value);
      expect(inner(`<div data-oid="d1d1d1" style="${value}"></div>`), value).toBe('\n  <div data-oid="d1d1d1"></div>\n');
      expect(removed, value).toHaveLength(1);
    }
    expect(style("background: url(https://evil.example/x.png)").removed).toEqual([{ what: "url", name: "https://evil.example/x.png", oid: "d1d1d1" }]);
  });
});

describe("sanitizeArtboard: styles", () => {
  const style = (value: string) => clean(`<div data-oid="d1d1d1" style="${value}"></div>`);

  it("keeps allowed properties, in their order, and drops the rest one by one", () => {
    const { html, removed } = style("display: flex; behavior: url(x.htc); gap: 24px; -moz-binding: url(x); cursor: pointer; pointer-events: none; color: #14142B");
    expect(html).toContain('style="display: flex; gap: 24px; color: #14142B;"');
    expect(removed.map((r) => r.name)).toEqual(["behavior", "-moz-binding", "cursor", "pointer-events"]);
  });

  it("drops custom properties, and var() of anything but --brand-*", () => {
    const { html, removed } = style("--x: red; color: var(--brand-primary); background: var(--not-brand); border-color: var(--brand-accent, var(--evil)); fill: var(--brand-text, #000)");
    expect(html).toContain('style="color: var(--brand-primary); fill: var(--brand-text, #000);"');
    expect(removed).toEqual([
      { what: "style", name: "--x", oid: "d1d1d1" },
      { what: "style", name: "background", oid: "d1d1d1" },
      { what: "style", name: "border-color", oid: "d1d1d1" },
    ]);
  });

  it("drops a declaration with a backslash (CSS escapes), expression(), javascript:, @import, image-set() or element()", () => {
    for (const value of [
      "color: re\\64",
      "background: u\\72l(http://x.example)",
      "width: expression(alert(1))",
      "width: EXPRESSION (alert(1))",
      "background: javascript:alert(1)",
      "background: java script:alert(1)",
      "font-family: @import 'x'",
      "background-image: image-set('a.png' 1x)",
      "background-image: -webkit-image-set('a.png' 1x)",
      "background: element(#x)",
      "background: -moz-element(#x)",
      "color: red /* comment */",
    ]) {
      const escaped = value.replace(/"/g, "&quot;");
      const { removed } = style(escaped);
      expect(inner(`<div data-oid="d1d1d1" style="${escaped}"></div>`), value).toBe('\n  <div data-oid="d1d1d1"></div>\n');
      expect(removed, value).toHaveLength(1);
    }
  });

  it("decodes entities before checking, so &#x6A;avascript: is still caught", () => {
    expect(style("background: url(&#x6A;avascript:alert(1))").removed).toEqual([{ what: "style", name: "background", oid: "d1d1d1" }]);
    expect(style("color: &#x5c;72ed").removed).toEqual([{ what: "style", name: "color", oid: "d1d1d1" }]);
  });

  it("lets position be static, relative or absolute only", () => {
    expect(style("position: absolute; top: 0").html).toContain('style="position: absolute; top: 0;"');
    expect(style("position: fixed").removed).toEqual([{ what: "style", name: "position", oid: "d1d1d1" }]);
    expect(style("position: sticky").removed).toHaveLength(1);
  });

  it("leaves out !important and writes CSS strings in single quotes", () => {
    expect(style('font-family: &quot;DM Sans&quot;, sans-serif !important').html).toContain("style=\"font-family: 'DM Sans', sans-serif;\"");
  });
});

describe("ids", () => {
  it("keeps valid unique ids, and gives the others ids that are the same every time", () => {
    const html = wrap('<p data-oid="p1p1p1">a</p><p data-oid="p1p1p1">dup</p><p data-oid="BAD">bad</p><p>none</p>');
    const first = parseArtboard(html);
    const again = parseArtboard(html);
    const oids = first.root.children.map((c) => (c.type === "element" ? c.oid : ""));
    expect(oids[0]).toBe("p1p1p1");
    expect(new Set(oids).size).toBe(4);
    for (const oid of oids) expect(oid).toMatch(/^[a-z0-9]{6}$/);
    expect(again.root.children.map((c) => (c.type === "element" ? c.oid : ""))).toEqual(oids);
  });

  it("gives the root the id it is asked to, whatever the file says", () => {
    expect(parseArtboard(wrap(""), { id: "zz99zz99" }).id).toBe("zz99zz99");
    expect(sanitizeArtboard(wrap(""), { id: "zz99zz99" }).html).toContain('data-oid="zz99zz99"');
  });
});

describe("parseArtboard", () => {
  it("reads the root's id, name, preset, place and size, and each layer's kind and label", () => {
    const tree = parseArtboard(
      '<div data-artboard data-oid="k3f9x2ab" data-name="Instagram post" data-preset="instagram-post" data-x="120" data-y="-40" style="width: 1080px; height: auto;">' +
        '<img data-oid="a1b2c3" src="../assets/logo.svg"><h1 data-oid="d4e5f6">Plans that <em>grow</em> with you, every single week of the year.</h1>' +
        '<svg data-oid="v1v1v1"><path d="M0 0"></path></svg><div data-oid="f1f1f1"><p>x</p></div><div data-oid="s1s1s1" data-name="Bar"></div>' +
        '<div data-oid="t1t1t1"><span>a</span><b>b</b></div><hr data-oid="h1h1h1"></div>',
    );
    expect(tree).toMatchObject({ id: "k3f9x2ab", name: "Instagram post", preset: "instagram-post", x: 120, y: -40, width: 1080, height: null, elementCount: 13 });
    const layers = tree.root.children.map((c) => (c.type === "element" ? [c.oid, c.kind, c.label] : null));
    expect(tree.root.kind).toBe("artboard");
    expect(layers).toEqual([
      ["a1b2c3", "image", "Image"],
      ["d4e5f6", "text", "Plans that grow with you, every single w…"],
      ["v1v1v1", "vector", "Vector"],
      ["f1f1f1", "frame", "Frame"],
      ["s1s1s1", "shape", "Bar"],
      ["t1t1t1", "text", "ab"],
      ["h1h1h1", "shape", "Line"],
    ]);
  });
});
