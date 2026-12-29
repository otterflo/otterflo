import { parseArtboard } from "@otterflo/design";
import { describe, expect, it } from "vitest";
import { changedLayers, layerPhrase } from "../review-sentence";

// A launch post, before and after somebody's changes.
const ID = "lnchpost";
const post = (inner: string, style = "width: 1080px; height: 675px; background: #23392f;") =>
  parseArtboard(`<div data-artboard data-oid="${ID}" data-name="01 Launch post" style="${style}">${inner}</div>`, { id: ID });

const brand = '<p data-oid="brand1" data-name="Hearth &amp; Co." style="color: #fff7e7;">Hearth &amp; Co.</p>';
const headline = (words: string, size = "96px") => `<h1 data-oid="head01" data-name="Headline" style="font-size: ${size};">${words}</h1>`;
const footer = '<p data-oid="foot01" style="font-size: 20px;">The winter collection · December 15</p>';
const star = '<img data-oid="star01" data-name="Folded star" src="star.png" alt="">';

const BEFORE = post(brand + headline("Gifts for everyone") + footer + star);

describe("the layers that changed in an artboard", () => {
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
