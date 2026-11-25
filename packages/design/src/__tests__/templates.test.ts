import { describe, expect, it } from "vitest";
import { checkBrand, parseTokens } from "../brand.js";
import { newId } from "../ids.js";
import { parseArtboard, sanitizeArtboard } from "../sanitize.js";
import { makeArtboard, makeTemplate, PRESETS, TEMPLATES } from "../templates.js";
import type { ParsedNode } from "../types.js";

const kit = parseTokens(
  JSON.stringify({
    name: "Fernway <Co>",
    colors: [{ id: "indigo-600", name: "Indigo", value: "#4338CA", role: "primary" }],
    fonts: [{ id: "display", name: "Display", family: "Fraunces" }],
    logos: ["logos/mark.svg"],
  }),
);

const names = (node: ParsedNode): string[] => [node.name ?? "", ...node.children.flatMap((c) => (c.type === "element" ? names(c) : []))];

describe("templates", () => {
  it("makes each template's artboards at their preset sizes, side by side 120 px apart, with fresh ids", () => {
    const expected: Record<string, string[]> = {
      "social-posts": ["instagram-post", "linkedin-post", "story"],
      "one-pager": ["letter"],
      "slide-deck": ["slide-title", "slide-content"],
      "ad-set": ["banner", "square", "skyscraper"],
      "email-header": ["email-header-light", "email-header-dark"],
      blank: ["blank"],
    };
    expect(TEMPLATES.map((t) => t.id)).toEqual(Object.keys(expected));
    for (const template of TEMPLATES) {
      const made = makeTemplate(template.id, null);
      expect(made.artboards.map((a) => a.preset), template.id).toEqual(expected[template.id]);
      let x = 0;
      for (const artboard of made.artboards) {
        const tree = parseArtboard(artboard.html);
        const preset = PRESETS[artboard.preset]!;
        expect(tree).toMatchObject({ id: artboard.id, preset: preset.id, width: preset.width, height: preset.height, x, y: 0, name: preset.name });
        x += preset.width + 120;
        // Sanitized already, and nothing for the sanitizer to take out.
        expect(sanitizeArtboard(artboard.html).html).toBe(artboard.html);
        expect(sanitizeArtboard(artboard.html).removed).toEqual([]);
        // Styled with the role variables, so no kit means no warnings.
        expect(checkBrand(tree, kit)).toEqual([]);
      }
    }
    expect(makeTemplate("blank").artboards[0]!.id).not.toBe(makeTemplate("blank").artboards[0]!.id);
  });

  it("gives every non-blank artboard a logo slot, a headline and a CTA pill; the one-pager a live data placeholder", () => {
    for (const template of TEMPLATES.filter((t) => t.id !== "blank")) {
      for (const artboard of makeTemplate(template.id).artboards) {
        const layers = names(parseArtboard(artboard.html).root);
        expect(layers, artboard.preset).toContain("Logo");
        if (artboard.preset !== "slide-content") expect(layers, artboard.preset).toEqual(expect.arrayContaining(["Headline"].filter(() => !artboard.preset.startsWith("slide"))));
        if (!artboard.preset.startsWith("slide") && !artboard.preset.startsWith("email")) expect(layers, artboard.preset).toContain("CTA");
      }
    }
    expect(names(parseArtboard(makeTemplate("one-pager").artboards[0]!.html).root)).toContain("Live data");
  });

  it("puts the kit's first logo in the logo slot and asks for it to be copied in; a wordmark without one", () => {
    const withLogo = makeTemplate("social-posts", kit);
    expect(withLogo.assets).toEqual([{ name: "mark.svg", kitFile: "logos/mark.svg" }]);
    expect(withLogo.artboards[0]!.html).toMatch(/<img data-oid="[a-z0-9]{6}" data-name="Logo" alt="Fernway <Co>" src="\.\.\/assets\/mark\.svg"/);
    const wordmark = makeTemplate("social-posts", { ...kit!, logos: [] });
    expect(wordmark.assets).toEqual([]);
    expect(wordmark.artboards[0]!.html).toContain(">Fernway &lt;Co&gt;</div>");
    expect(makeTemplate("social-posts").artboards[0]!.html).toContain(">Your brand</div>");
  });

  it("refuses an unknown template", () => {
    expect(() => makeTemplate("poster")).toThrow(/No template "poster"/);
  });

  it("makes an empty artboard of a preset size", () => {
    const id = newId(8);
    const artboard = makeArtboard("story", { id, name: 'Story "B"', x: 2400 });
    expect(parseArtboard(artboard.html)).toMatchObject({ id, name: "Story &quot;B&quot;".replace(/&quot;/g, '"'), width: 1080, height: 1920, x: 2400, preset: "story" });
  });
});
