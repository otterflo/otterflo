import { describe, expect, it } from "vitest";
import { DOMSerializer } from "@tiptap/pm/model";
import { createPageKit } from "../extensions";
import { imageCaption, languageLabel, withLanguage } from "../node-views";

const kit = createPageKit();

describe("the page's schema", () => {
  it("shows raw HTML as text, never as markup", () => {
    const node = kit.schema.nodes.rawBlock!.create({ raw: '<img src="https://evil.example/x.png"><script>alert(1)</script>', kind: "html" });
    const spec = kit.schema.nodes.rawBlock!.spec.toDOM!(node) as unknown as [string, Record<string, string>, string];
    expect(spec[0]).toBe("div");
    expect(spec[2]).toBe('<img src="https://evil.example/x.png"><script>alert(1)</script>');
  });

  it("keeps a javascript: link as text, without a live href", () => {
    const mark = kit.schema.marks.link!.create({ href: "javascript:alert(1)" });
    const spec = kit.schema.marks.link!.spec.toDOM!(mark, true) as unknown as [string, Record<string, string>];
    expect(spec[1].href ?? "").toBe("");
    const safe = kit.schema.marks.link!.spec.toDOM!(kit.schema.marks.link!.create({ href: "../Sales/notes.md" }), true) as unknown as [
      string,
      Record<string, string>,
    ];
    expect(safe[1].href).toBe("../Sales/notes.md");
  });

  it("knows the callout kinds and keeps each one's alert", () => {
    for (const kind of ["note", "tip", "important", "warning", "caution"]) {
      const text = `> [!${kind.toUpperCase()}]\n> Body.`;
      const json = kit.manager.parse(text).content![0]!;
      expect(json).toMatchObject({ type: "callout", attrs: { kind } });
      expect(kit.manager.renderNodes(json, { type: "doc", content: [json] })).toBe(text);
    }
    expect(typeof DOMSerializer).toBe("function");
  });
});

describe("code block languages", () => {
  it("names the first word of the info string, and swaps only it", () => {
    expect(languageLabel("ts title=\"a.ts\"")).toBe("TypeScript");
    expect(languageLabel("yml")).toBe("YAML");
    expect(languageLabel("")).toBe("Plain text");
    expect(languageLabel("mermaid")).toBe("mermaid");
    expect(withLanguage('ts title="a.ts"', "javascript")).toBe('javascript title="a.ts"');
    expect(withLanguage("ts", "")).toBeNull();
  });
});

describe("image captions", () => {
  it("reads the Markdown title as the caption and keeps it on save", () => {
    const text = '![Two mugs on a table](images/mugs.png "Cover photo by Sam Taylor")';
    const doc = kit.manager.parse(text);
    type Json = { type?: string; attrs?: Record<string, unknown>; content?: Json[] };
    const find = (node: Json): Json | undefined => (node.type === "image" ? node : node.content?.map(find).find(Boolean));
    const image = find(doc)!;
    expect(image).toMatchObject({ type: "image", attrs: { alt: "Two mugs on a table", title: "Cover photo by Sam Taylor" } });
    expect(imageCaption(image.attrs!.title)).toBe("Cover photo by Sam Taylor");
    expect(kit.manager.renderNodes(image as never, doc)).toContain('"Cover photo by Sam Taylor"');
  });

  it("has no caption without a title, whatever the alt text says", () => {
    expect(imageCaption(undefined)).toBe("");
    expect(imageCaption(null)).toBe("");
    expect(imageCaption("   ")).toBe("");
  });
});
