import { describe, expect, it } from "vitest";
import { bindOf, boundElements, replaceBoundContent } from "../bound-html";

const artboard = `<div data-artboard data-oid="k3f9x2ab" data-name="One-pager" style="width: 1200px; height: 1760px;">
  <h1 data-oid="d4e5f6" data-name="Headline" style="font-size: 96px;">A strong close &lt;b&gt;</h1>
  <div data-oid="g7h8i9" data-name="Revenue" data-bind="rv7k2m" style="height: 240px;"><p data-oid="aaaaaa">Placeholder</p></div>
  <img data-oid="a1b2c3" src="../assets/logo.svg" alt="a > b">
  <div data-oid="h1h1h1" data-bind="nm2p3q" style="content: '>';"></div>
</div>`;

describe("boundElements", () => {
  it("lists bound elements in document order", () => {
    expect(boundElements(artboard)).toEqual([
      { oid: "g7h8i9", bind: "rv7k2m" },
      { oid: "h1h1h1", bind: "nm2p3q" },
    ]);
  });

  it("finds none in an artboard without bindings", () => {
    expect(boundElements('<div data-artboard data-oid="a"><p data-oid="b">Hi</p></div>')).toEqual([]);
  });

  it("ignores an empty data-bind", () => {
    expect(boundElements('<div data-artboard data-oid="a"><p data-oid="b" data-bind="">Hi</p></div>')).toEqual([]);
  });
});

describe("bindOf", () => {
  it("reads an element's binding", () => {
    expect(bindOf(artboard, "g7h8i9")).toBe("rv7k2m");
    expect(bindOf(artboard, "d4e5f6")).toBeNull();
    expect(bindOf(artboard, "missing")).toBeNull();
  });

  it("reads single-quoted and unquoted values", () => {
    expect(bindOf("<div data-oid='x1' data-bind='abc123'></div>", "x1")).toBe("abc123");
    expect(bindOf("<div data-oid=x1 data-bind=abc123></div>", "x1")).toBe("abc123");
  });
});

describe("replaceBoundContent", () => {
  it("swaps each bound element's content and keeps the element", () => {
    const out = replaceBoundContent(artboard, (bind) => `<span>${bind}</span>`);
    expect(out).toContain('<div data-oid="g7h8i9" data-name="Revenue" data-bind="rv7k2m" style="height: 240px;"><span>rv7k2m</span></div>');
    expect(out).toContain(`<div data-oid="h1h1h1" data-bind="nm2p3q" style="content: '>';"><span>nm2p3q</span></div>`);
    expect(out).not.toContain("Placeholder");
    expect(out).toContain("A strong close &lt;b&gt;");
  });

  it("leaves elements whose binding the callback doesn't draw", () => {
    const out = replaceBoundContent(artboard, (bind) => (bind === "rv7k2m" ? "X" : null));
    expect(out).toContain('data-bind="rv7k2m" style="height: 240px;">X</div>');
    expect(out).toContain(`style="content: '>';"></div>`);
  });

  it("returns the same text when nothing is bound", () => {
    const html = '<div data-artboard data-oid="a"><p data-oid="b">Hi</p></div>';
    expect(replaceBoundContent(html, () => "X")).toBe(html);
  });

  it("swaps a bound parent once, taking a bound child with it", () => {
    const html = '<div data-oid="p" data-bind="outer"><div data-oid="c" data-bind="inner">old</div></div><p data-oid="z">after</p>';
    const calls: string[] = [];
    const out = replaceBoundContent(html, (bind) => {
      calls.push(bind);
      return `[${bind}]`;
    });
    expect(calls).toEqual(["outer"]);
    expect(out).toBe('<div data-oid="p" data-bind="outer">[outer]</div><p data-oid="z">after</p>');
  });

  it("matches nested elements of the same tag to the right end tag", () => {
    const html = '<div data-oid="p" data-bind="b1"><div><div>deep</div></div></div><div data-oid="q">keep</div>';
    expect(replaceBoundContent(html, () => "V")).toBe('<div data-oid="p" data-bind="b1">V</div><div data-oid="q">keep</div>');
  });

  it("handles self-closed SVG children inside a bound element", () => {
    const html = '<div data-oid="p" data-bind="b1"><svg viewBox="0 0 2 2"><path d="M0 0"/><circle r="1"/></svg></div><p data-oid="q">x</p>';
    expect(replaceBoundContent(html, () => "V")).toBe('<div data-oid="p" data-bind="b1">V</div><p data-oid="q">x</p>');
  });
});
