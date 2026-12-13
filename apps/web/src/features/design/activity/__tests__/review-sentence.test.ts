import { parseArtboard } from "@otterflo/design";
import { describe, expect, it } from "vitest";
import { changedLayers, layerPhrase, reviewSentence, type LayerChange } from "../review-sentence";

// The launch post (First Light, "Design canvas"), before and after the agent's changes.
const ID = "lnchpost";
const post = (inner: string, style = "width: 1080px; height: 675px; background: #23392f;") =>
  parseArtboard(`<div data-artboard data-oid="${ID}" data-name="01 Launch post" style="${style}">${inner}</div>`, { id: ID });

const brand = '<p data-oid="brand1" data-name="Hearth &amp; Co." style="color: #fff7e7;">Hearth &amp; Co.</p>';
const headline = (words: string, size = "96px") => `<h1 data-oid="head01" data-name="Headline" style="font-size: ${size};">${words}</h1>`;
const footer = '<p data-oid="foot01" style="font-size: 20px;">The winter collection · December 15</p>';
const star = '<img data-oid="star01" data-name="Folded star" src="star.png" alt="">';

const BEFORE = post(brand + headline("Gifts for everyone") + footer + star);

describe("the layers an agent changed in an artboard", () => {
  it("finds a layer whose words changed, and only that one", () => {
    const after = post(brand + headline("Home for the holidays") + footer + star);
    expect(changedLayers(BEFORE, after)).toEqual([{ oid: "head01", change: "updated", phrase: "the headline" }]);
  });

  it("finds restyled layers, added ones (not their children) and taken out ones", () => {
    const after = post(
      brand +
        headline("Gifts for everyone", "104px") +
        footer +
        '<div data-oid="badge1" data-name="Badge"><span data-oid="badge2">New</span></div>',
    );
    expect(changedLayers(BEFORE, after)).toEqual([
      { oid: "head01", change: "updated", phrase: "the headline" },
      { oid: "badge1", change: "added", phrase: "the badge" },
      { oid: "star01", change: "removed", phrase: "the folded star" },
    ]);
  });

  it("doesn't count the parent of a layer added or taken out", () => {
    const after = post(brand + headline("Home for the holidays") + footer + star + '<span data-oid="badge1" data-name="Badge">New in</span>');
    expect(changedLayers(BEFORE, after).map((layer) => [layer.oid, layer.change])).toEqual([
      ["head01", "updated"],
      ["badge1", "added"],
    ]);
    expect(changedLayers(BEFORE, post(brand + headline("Gifts for everyone") + star)).map((layer) => [layer.oid, layer.change])).toEqual([
      ["foot01", "removed"],
    ]);
  });

  it("finds a layer moved to another place or parent", () => {
    // The footer moved above the headline: the artboard's order changed.
    expect(changedLayers(BEFORE, post(brand + footer + headline("Gifts for everyone") + star))).toEqual([
      { oid: ID, change: "updated", phrase: "“01 Launch post”" },
    ]);
    // The star went into a new group: the group is added, the star moved.
    const grouped = post(brand + headline("Gifts for everyone") + footer + `<div data-oid="group1" data-name="Art">${star}</div>`);
    expect(changedLayers(BEFORE, grouped).map((layer) => [layer.oid, layer.change])).toEqual([["group1", "added"]]);
  });

  it("counts the artboard itself when its own styles changed, and nothing when nothing did", () => {
    const after = post(brand + headline("Gifts for everyone") + footer + star, "width: 1080px; height: 675px; background: #1e2f27;");
    expect(changedLayers(BEFORE, after)).toEqual([{ oid: ID, change: "updated", phrase: "“01 Launch post”" }]);
    expect(changedLayers(BEFORE, post(brand + headline("Gifts for everyone") + footer + star))).toEqual([]);
  });
});

describe("what the sentence calls a layer", () => {
  it("names plain names with “the”, and quotes the rest", () => {
    expect(layerPhrase({ kind: "text", name: "Headline", label: "Headline" })).toBe("the headline");
    expect(layerPhrase({ kind: "image", name: "Folded star", label: "Folded star" })).toBe("the folded star");
    expect(layerPhrase({ kind: "text", name: "Hearth & Co.", label: "Hearth & Co." })).toBe("“Hearth & Co.”");
    expect(layerPhrase({ kind: "frame", name: "CTA", label: "CTA" })).toBe("“CTA”");
  });

  it("calls an unnamed text layer by its words, and any other by its kind", () => {
    expect(layerPhrase({ kind: "text", name: null, label: "Home for the holidays" })).toBe("“Home for the holidays”");
    expect(layerPhrase({ kind: "text", name: null, label: "Text" })).toBe("the text");
    expect(layerPhrase({ kind: "image", name: null, label: "Image" })).toBe("the image");
    expect(layerPhrase({ kind: "artboard", name: "03 Story", label: "03 Story" })).toBe("“03 Story”");
  });
});

describe("the Keep bar's sentence for a design", () => {
  const layer = (change: LayerChange["change"], phrase: string): LayerChange => ({ oid: phrase, change, phrase });

  it("says what one change was", () => {
    expect(reviewSentence({ agent: "Otterflo", created: [], layers: [layer("updated", "the headline")] })).toBe("Otterflo updated the headline");
    expect(reviewSentence({ agent: "Claude Code", created: [], layers: [layer("removed", "the folded star")] })).toBe("Claude Code removed the folded star");
    expect(reviewSentence({ agent: "Otterflo", created: ["03 Story"], layers: [] })).toBe("Otterflo added “03 Story”");
    expect(reviewSentence({ agent: "Otterflo", created: [null], layers: [] })).toBe("Otterflo added an artboard");
  });

  it("counts several", () => {
    const three = [layer("updated", "the headline"), layer("added", "the badge"), layer("updated", "the footer")];
    expect(reviewSentence({ agent: "Otterflo", created: [], layers: three })).toBe("Otterflo updated 3 layers");
    expect(reviewSentence({ agent: "Otterflo", created: [], layers: [layer("added", "a"), layer("added", "b")] })).toBe("Otterflo added 2 layers");
    expect(reviewSentence({ agent: "Otterflo", created: ["03 Story", "04 Gifts"], layers: [] })).toBe("Otterflo added 2 artboards");
    expect(reviewSentence({ agent: "Otterflo", created: ["03 Story"], layers: [layer("updated", "the headline")] })).toBe(
      "Otterflo added “03 Story” and updated the headline",
    );
  });

  it("falls back when it can't tell", () => {
    expect(reviewSentence({ agent: "Otterflo", created: [], layers: null })).toBe("Otterflo changed this design");
    expect(reviewSentence({ agent: "Otterflo", created: [], layers: [] })).toBe("Otterflo changed this design");
  });
});
