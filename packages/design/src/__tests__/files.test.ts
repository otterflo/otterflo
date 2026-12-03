import { describe, expect, it } from "vitest";
import {
  artboardSlug,
  derivedArtboardId,
  freeArtboardFileName,
  isArtboardFileName,
  planArtboardFiles,
  resolveArtboardFiles,
  rootIdOf,
} from "../files.js";
import { designDisplayName, isDesignFolder, isLegacyDesignName, isManifestName } from "../limits.js";

describe("what makes a design", () => {
  it("is a folder holding design.json, in any case, or one still named .design", () => {
    expect(isDesignFolder("Social posts", ["design.json", "index.html"])).toBe(true);
    expect(isDesignFolder("Social posts", ["DESIGN.JSON"])).toBe(true);
    expect(isDesignFolder("Social posts", ["notes.md", "design.json.bak"])).toBe(false);
    expect(isDesignFolder("social-posts.design", [])).toBe(true);
    expect(isDesignFolder(".design", [])).toBe(false);
    expect(isManifestName("Design.json")).toBe(true);
    expect(isLegacyDesignName("Deck.DESIGN")).toBe(true);
  });

  it("reads its name without a legacy ending", () => {
    expect(designDisplayName("social-posts.design")).toBe("social-posts");
    expect(designDisplayName("Social posts")).toBe("Social posts");
  });
});

describe("artboard file names", () => {
  it("are slugs of the artboard's name", () => {
    expect(artboardSlug("Instagram post")).toBe("instagram-post");
    expect(artboardSlug("  Café — Q4 / Story #2 ")).toBe("cafe-q4-story-2");
    expect(artboardSlug("")).toBe("artboard");
    expect(artboardSlug("✨")).toBe("artboard");
    expect(artboardSlug(null)).toBe("artboard");
    const long = artboardSlug("A very long artboard name that keeps going and going well past sixty characters");
    expect(long.length).toBeLessThanOrEqual(60);
    expect(long.endsWith("-")).toBe(false);
  });

  it("take the next free number", () => {
    expect(freeArtboardFileName("Instagram post", [])).toBe("instagram-post.html");
    expect(freeArtboardFileName("Instagram post", ["Instagram-Post.html", "instagram-post-2.html"])).toBe("instagram-post-3.html");
  });

  it("are .html files", () => {
    expect(isArtboardFileName("story.html")).toBe(true);
    expect(isArtboardFileName("Story.HTML")).toBe(true);
    expect(isArtboardFileName(".html")).toBe(false);
    expect(isArtboardFileName("notes.md")).toBe(false);
  });
});

describe("resolveArtboardFiles", () => {
  const manifest = { files: { k3f9x2ab: "instagram-post.html", p0q1r2cd: "linkedin-post.html" } };

  it("takes the ids design.json records, by file name in any case", () => {
    const resolved = resolveArtboardFiles(
      [
        { nodeId: "n1", name: "instagram-post.html" },
        { nodeId: "n2", name: "LinkedIn-Post.html" },
      ],
      manifest,
    );
    expect(resolved.map((file) => [file.id, file.recorded])).toEqual([
      ["k3f9x2ab", true],
      ["p0q1r2cd", true],
    ]);
  });

  it("keeps reading legacy <id>.html files", () => {
    const resolved = resolveArtboardFiles([{ nodeId: "n1", name: "a1b2c3d4.html" }], {});
    expect(resolved[0]).toMatchObject({ id: "a1b2c3d4", recorded: false });
  });

  it("gives a hand-made file an id made from its node, the same every time", () => {
    const first = resolveArtboardFiles([{ nodeId: "n9", name: "hero.html" }], manifest)[0]!;
    const again = resolveArtboardFiles([{ nodeId: "n9", name: "hero.html" }], manifest)[0]!;
    expect(first.id).toMatch(/^[a-z0-9]{8}$/);
    expect(again.id).toBe(first.id);
    expect(first.recorded).toBe(false);
    expect(derivedArtboardId("n9", new Set())).toBe(first.id);
  });

  it("keeps a renamed file's id: known by node, or claimed by its root while design.json catches up", () => {
    const renamed = [
      { nodeId: "n1", name: "hero.html" },
      { nodeId: "n2", name: "linkedin-post.html" },
    ];
    expect(resolveArtboardFiles(renamed, manifest, { known: new Map([["n1", "k3f9x2ab"]]) })[0]!.id).toBe("k3f9x2ab");
    expect(resolveArtboardFiles(renamed, manifest, { rootIds: new Map([["n1", "k3f9x2ab"]]) })[0]!.id).toBe("k3f9x2ab");
  });

  it("never gives one id to two files", () => {
    // A copy of instagram-post.html, root and all, is an artboard of its own.
    const resolved = resolveArtboardFiles(
      [
        { nodeId: "n1", name: "instagram-post.html" },
        { nodeId: "n3", name: "instagram-post copy.html" },
      ],
      manifest,
      { rootIds: new Map([["n3", "k3f9x2ab"]]) },
    );
    expect(resolved[0]!.id).toBe("k3f9x2ab");
    expect(resolved[1]!.id).not.toBe("k3f9x2ab");
  });

  it("reads the root's id", () => {
    expect(rootIdOf('<div data-artboard data-oid="k3f9x2ab" data-name="Hero" style="width: 10px;"></div>')).toBe("k3f9x2ab");
    expect(rootIdOf("<p>no root</p>")).toBeNull();
  });
});

describe("planArtboardFiles", () => {
  it("names files after their artboards, in the panel's order", () => {
    const plan = planArtboardFiles([
      { id: "aaaaaaa1", fileName: "aaaaaaa1.html", name: "Instagram post" },
      { id: "aaaaaaa2", fileName: "hero.html", name: "Instagram post" },
      { id: "aaaaaaa3", fileName: "draft.html", name: "Instagram post" },
    ]);
    // A legacy <id>.html keeps its name until the one-time rename.
    expect(plan.renames).toEqual([
      { id: "aaaaaaa2", from: "hero.html", to: "instagram-post.html" },
      { id: "aaaaaaa3", from: "draft.html", to: "instagram-post-2.html" },
    ]);
    expect(plan.files).toEqual({ aaaaaaa1: "aaaaaaa1.html", aaaaaaa2: "instagram-post.html", aaaaaaa3: "instagram-post-2.html" });
  });

  it("renames legacy <id>.html files too in the one-time rename", () => {
    const plan = planArtboardFiles(
      [
        { id: "aaaaaaa1", fileName: "aaaaaaa1.html", name: "Instagram post" },
        { id: "aaaaaaa2", fileName: "aaaaaaa2.html", name: "Instagram post" },
      ],
      [],
      { renameLegacy: true },
    );
    expect(plan.renames).toEqual([
      { id: "aaaaaaa1", from: "aaaaaaa1.html", to: "instagram-post.html" },
      { id: "aaaaaaa2", from: "aaaaaaa2.html", to: "instagram-post-2.html" },
    ]);
  });

  it("renames only the artboard that was renamed", () => {
    const plan = planArtboardFiles([
      { id: "aaaaaaa1", fileName: "instagram-post.html", name: "Hero" },
      { id: "aaaaaaa2", fileName: "instagram-post-2.html", name: "Instagram post" },
    ]);
    expect(plan.renames).toEqual([{ id: "aaaaaaa1", from: "instagram-post.html", to: "hero.html" }]);
    expect(plan.files).toEqual({ aaaaaaa1: "hero.html", aaaaaaa2: "instagram-post-2.html" });
  });

  it("leaves names that fit alone, case included, and avoids names other files have", () => {
    expect(planArtboardFiles([{ id: "aaaaaaa1", fileName: "Story.HTML", name: "Story" }]).renames).toEqual([]);
    const plan = planArtboardFiles([{ id: "aaaaaaa1", fileName: "x.html", name: "Story" }], ["story.html"]);
    expect(plan.renames).toEqual([{ id: "aaaaaaa1", from: "x.html", to: "story-2.html" }]);
  });
});
