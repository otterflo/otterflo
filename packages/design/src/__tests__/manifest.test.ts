import { describe, expect, it } from "vitest";
import { emptyManifest, mergeManifest, parseManifest, serializeManifest } from "../manifest.js";
import type { Binding, DesignManifest } from "../types.js";

const binding = (sql: string): Binding => ({ source: "3f0c", sql, shape: "value", fields: { value: "revenue" }, refresh: "hourly" });

describe("parseManifest", () => {
  it("reads a manifest, keeping unknown keys", () => {
    const manifest = parseManifest(
      JSON.stringify({ format: 1, order: ["k3f9x2ab", "p0q1r2cd"], brandKit: "/General/Company/brand", template: "social-posts", bindings: { rv7k2m: binding("select 1") }, futureKey: { a: 1 } }),
    );
    expect(manifest).toEqual({
      format: 1,
      order: ["k3f9x2ab", "p0q1r2cd"],
      brandKit: "/General/Company/brand",
      template: "social-posts",
      bindings: { rv7k2m: binding("select 1") },
      futureKey: { a: 1 },
    });
  });

  it("reads anything else forgivingly", () => {
    expect(parseManifest("not json")).toEqual(emptyManifest());
    expect(parseManifest("")).toEqual(emptyManifest());
    expect(parseManifest(null)).toEqual(emptyManifest());
    expect(parseManifest("[1,2]")).toEqual(emptyManifest());
    const odd = parseManifest(
      JSON.stringify({
        order: ["k3f9x2ab", "BAD", "k3f9x2ab", 7, "p0q1r2cd"],
        brandKit: "relative/path",
        bindings: { rv7k2m: { source: "x", sql: "select 1", shape: "value", fields: { value: "v" } }, bad: binding("x"), zz99zz: { source: 1 } },
      }),
    );
    expect(odd.order).toEqual(["k3f9x2ab", "p0q1r2cd"]);
    expect(odd.brandKit).toBeUndefined();
    // A binding without refresh reads as manual.
    expect(odd.bindings).toEqual({ rv7k2m: { source: "x", sql: "select 1", shape: "value", fields: { value: "v" }, refresh: "manual" } });
  });

  it("serializes known keys first and parses back the same", () => {
    const manifest: DesignManifest = { ...emptyManifest(), extra: true, order: ["k3f9x2ab"], template: "blank" };
    const text = serializeManifest(manifest);
    expect(text.startsWith('{\n  "format": 1,\n  "order": [\n    "k3f9x2ab"\n  ],\n  "template": "blank",\n  "bindings": {},\n  "extra": true\n}')).toBe(true);
    expect(parseManifest(text)).toEqual(manifest);
  });
});

describe("mergeManifest", () => {
  const base: DesignManifest = { format: 1, order: ["aaaaaaaa", "bbbbbbbb", "cccccccc"], bindings: { aaa111: binding("a"), bbb222: binding("b") }, theirs: 1 };

  it("takes the writer's order, adding ids it didn't know, and merges bindings by id", () => {
    const mine: DesignManifest = { format: 1, order: ["cccccccc", "aaaaaaaa", "dddddddd"], bindings: { bbb222: binding("b2"), ccc333: binding("c") }, mine: 2 };
    expect(mergeManifest(base, mine)).toEqual({
      format: 1,
      order: ["cccccccc", "aaaaaaaa", "dddddddd", "bbbbbbbb"],
      bindings: { aaa111: binding("a"), bbb222: binding("b2"), ccc333: binding("c") },
      theirs: 1,
      mine: 2,
    });
  });

  it("with the manifest the writer started from, keeps what the writer removed removed", () => {
    const ancestor: DesignManifest = { format: 1, order: ["aaaaaaaa", "bbbbbbbb"], bindings: { aaa111: binding("a"), bbb222: binding("b") }, template: "blank" };
    const mine: DesignManifest = { format: 1, order: ["aaaaaaaa"], bindings: { aaa111: binding("a") } };
    const merged = mergeManifest(base, mine, ancestor);
    expect(merged.order).toEqual(["aaaaaaaa", "cccccccc"]);
    expect(merged.bindings).toEqual({ aaa111: binding("a") });
    expect(merged.template).toBeUndefined();
    expect(merged.theirs).toBe(1);
  });
});

describe("files: each artboard's file by its id", () => {
  it("reads the entries it can, and writes them after order", () => {
    const manifest = parseManifest(
      JSON.stringify({ order: ["k3f9x2ab"], files: { k3f9x2ab: "instagram-post.html", BAD: "x.html", p0q1r2cd: "../escape.html", zzzzzzzz: "notes.md" } }),
    );
    expect(manifest.files).toEqual({ k3f9x2ab: "instagram-post.html" });
    const text = serializeManifest(manifest);
    expect(text.startsWith('{\n  "format": 1,\n  "order": [\n    "k3f9x2ab"\n  ],\n  "files": {\n    "k3f9x2ab": "instagram-post.html"\n  },')).toBe(true);
    expect(parseManifest(text)).toEqual(manifest);
    // Legacy manifests have none, and write none.
    expect(serializeManifest(emptyManifest())).not.toContain('"files"');
  });

  it("merges by id, so a rename recorded since the writer read it isn't undone", () => {
    const ancestor: DesignManifest = { format: 1, order: ["aaaaaaaa", "bbbbbbbb"], files: { aaaaaaaa: "one.html", bbbbbbbb: "two.html" }, bindings: {} };
    const base: DesignManifest = { ...ancestor, files: { aaaaaaaa: "hero.html", bbbbbbbb: "two.html" } };
    const mine: DesignManifest = { format: 1, order: ["aaaaaaaa", "cccccccc"], files: { aaaaaaaa: "one.html", cccccccc: "three.html" }, bindings: {} };
    expect(mergeManifest(base, mine, ancestor).files).toEqual({ aaaaaaaa: "hero.html", cccccccc: "three.html" });
  });
});
