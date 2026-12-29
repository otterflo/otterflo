import { describe, expect, it } from "vitest";
import { emptyTree, loadTree } from "@/lib/tree/tree-state";
import { fullTree, node } from "@/test/fixtures";
import { designFiles, freeArtboardId, freeAssetName, kitFile, kitFiles, orderArtboards, orderWith } from "../design-files";

const tree = loadTree(
  emptyTree,
  fullTree([
    node({ id: "g", name: "General", kind: "folder" }),
    node({ id: "company", name: "Company", kind: "folder", parentId: "g", rootId: "g" }),
    node({ id: "brand", name: "brand", kind: "folder", parentId: "company", rootId: "g" }),
    node({ id: "tokens", name: "tokens.json", parentId: "brand", rootId: "g" }),
    node({ id: "fonts", name: "fonts", kind: "folder", parentId: "brand", rootId: "g" }),
    node({ id: "font", name: "Fraunces.woff2", parentId: "fonts", rootId: "g" }),
    node({ id: "m", name: "Marketing", kind: "folder" }),
    node({ id: "d", name: "social-posts.design", kind: "folder", parentId: "m", rootId: "m" }),
    node({ id: "manifest", name: "design.json", parentId: "d", rootId: "m" }),
    node({ id: "ab", name: "artboards", kind: "folder", parentId: "d", rootId: "m" }),
    node({ id: "a1", name: "k3f9x2ab.html", parentId: "ab", rootId: "m" }),
    node({ id: "a2", name: "p0q1r2cd.html", parentId: "ab", rootId: "m" }),
    node({ id: "stray", name: "notes.txt", parentId: "ab", rootId: "m" }),
    node({ id: "as", name: "assets", kind: "folder", parentId: "d", rootId: "m" }),
    node({ id: "logo", name: "logo.svg", parentId: "as", rootId: "m" }),
  ]),
);

describe("a design's files", () => {
  it("finds the manifest, the artboards by id and the assets", () => {
    const files = designFiles(tree, "d");
    expect(files.manifest?.id).toBe("manifest");
    expect(files.artboards.map((file) => file.id).sort()).toEqual(["k3f9x2ab", "p0q1r2cd"]);
    expect(files.assets.map((asset) => asset.name)).toEqual(["logo.svg"]);
  });

  it("reads ids from design.json's files, keeps them across a rename, and never takes index.html for an artboard", () => {
    const marked = loadTree(
      emptyTree,
      fullTree([
        node({ id: "m", name: "Marketing", kind: "folder" }),
        node({ id: "p", name: "Social posts", kind: "folder", parentId: "m", rootId: "m" }),
        node({ id: "pm", name: "design.json", parentId: "p", rootId: "m" }),
        node({ id: "pi", name: "index.html", parentId: "p", rootId: "m" }),
        node({ id: "pab", name: "artboards", kind: "folder", parentId: "p", rootId: "m" }),
        node({ id: "b1", name: "instagram-post.html", parentId: "pab", rootId: "m" }),
        node({ id: "b2", name: "hero.html", parentId: "pab", rootId: "m" }),
        node({ id: "b3", name: "a1b2c3d4.html", parentId: "pab", rootId: "m" }),
        node({ id: "b4", name: "Notes.TXT", parentId: "pab", rootId: "m" }),
      ]),
    );
    const manifest = { files: { k3f9x2ab: "instagram-post.html", p0q1r2cd: "linkedin-post.html" } };
    const ids = (files: ReturnType<typeof designFiles>) => Object.fromEntries(files.artboards.map((file) => [file.node.id, file.id]));

    const read = ids(designFiles(marked, "p", { manifest }));
    expect(Object.keys(read).sort()).toEqual(["b1", "b2", "b3"]);
    expect(read.b1).toBe("k3f9x2ab");
    // A legacy <id>.html still reads by its name; a hand-made file gets an id from its node.
    expect(read.b3).toBe("a1b2c3d4");
    expect(read.b2).toMatch(/^[a-z0-9]{8}$/);
    expect(ids(designFiles(marked, "p", { manifest })).b2).toBe(read.b2);

    // linkedin-post.html was renamed to hero.html, and design.json hasn't caught up: the page that
    // knew the file keeps its id.
    expect(ids(designFiles(marked, "p", { manifest, known: new Map([["b2", "p0q1r2cd"]]) })).b2).toBe("p0q1r2cd");
  });

  it("opens a design without design.json or folders as an empty one", () => {
    const files = designFiles(tree, "m");
    expect(files.manifest).toBeNull();
    expect(files.artboards).toEqual([]);
    expect(files.assets).toEqual([]);
  });

  it("orders artboards by the manifest, then the rest by name; ids with no file are skipped", () => {
    const artboards = [
      { id: "c", name: "Story" },
      { id: "a", name: "Instagram post" },
      { id: "b", name: "LinkedIn post" },
      { id: "d", name: "Banner" },
    ];
    expect(orderArtboards(artboards, ["b", "missing", "a", "b"], (artboard) => artboard.name).map((artboard) => artboard.id)).toEqual(["b", "a", "d", "c"]);
  });

  it("puts an artboard that comes back where it was, and a new one at the end", () => {
    expect(orderWith(["b", "c"], "a", 0)).toEqual(["a", "b", "c"]);
    expect(orderWith(["b", "c", "a"], "a", 1)).toEqual(["b", "a", "c"]);
    expect(orderWith(["b", "c"], "a")).toEqual(["b", "c", "a"]);
    expect(orderWith(["b"], "a", 5)).toEqual(["b", "a"]);
  });

  it("finds the brand kit and its files", () => {
    const kit = kitFiles(tree, "/General/Company/brand");
    expect(kit.folder?.id).toBe("brand");
    expect(kit.tokens?.id).toBe("tokens");
    expect(kitFile(tree, "brand", "fonts/Fraunces.woff2")?.id).toBe("font");
    expect(kitFile(tree, "brand", "../secrets.txt")).toBeNull();
    expect(kitFiles(tree, "/General/Nowhere")).toEqual({ folder: null, tokens: null });
  });

  it("picks an artboard id that isn't taken", () => {
    const ids = ["k3f9x2ab", "zzzzzzzz"];
    let call = 0;
    expect(freeArtboardId(new Set(["k3f9x2ab"]), () => ids[call++]!)).toBe("zzzzzzzz");
  });

  it("names an uploaded asset like design_add_asset does", () => {
    expect(freeAssetName(["logo.png"], "acme-mark.png")).toBe("acme-mark.png");
    expect(freeAssetName(["logo.png", "Logo 2.png"], "logo.png")).toBe("logo 3.png");
    expect(freeAssetName([], "my/../photo?.jpg")).toBe("my-.-photo-.jpg");
  });
});
