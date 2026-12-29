import { describe, expect, it } from "vitest";
import type { StorageNode } from "@/lib/storage/types";
import { emptyTree, loadTree } from "@/lib/tree/tree-state";
import { parseArtboard } from "@otterflo/design";
import { htmlForCopy, layersForCopy } from "../copy-html";
import { saveFolderChoices } from "../folders";

const author = { id: "u1", name: "Alex Morgan", agent: null } as unknown as StorageNode["updatedBy"];
const node = (id: string, parentId: string | null, name: string, kind: "folder" | "file", path: string, rootId = "root"): StorageNode => ({
  id,
  parentId,
  rootId,
  kind,
  name,
  path,
  updatedAt: "2026-11-25T10:00:00Z",
  updatedBy: author,
});

function tree(nodes: StorageNode[]) {
  return loadTree(emptyTree, { full: true, cursor: "1", nodes, removed: [] });
}

describe("save folders", () => {
  const base = [
    node("root", null, "Marketing", "folder", "/Marketing"),
    node("spring", "root", "Spring launch", "folder", "/Marketing/Spring launch"),
    node("design", "spring", "social-posts.design", "folder", "/Marketing/Spring launch/social-posts.design"),
    node("boards", "design", "artboards", "folder", "/Marketing/Spring launch/social-posts.design/artboards"),
    node("other", "root", "Brand refresh", "folder", "/Marketing/Brand refresh"),
  ];

  it("offers exports beside the design first, before it exists", () => {
    const choices = saveFolderChoices(tree(base), "design");
    expect(choices.map((choice) => [choice.path, choice.node?.id ?? null])).toEqual([
      ["/Marketing/Spring launch/exports", null],
      ["/Marketing/Spring launch", "spring"],
      ["/Marketing", "root"],
      ["/Marketing/Brand refresh", "other"],
    ]);
  });

  it("uses the exports folder that is there, and never a folder inside a design", () => {
    const choices = saveFolderChoices(tree([...base, node("exports", "spring", "Exports", "folder", "/Marketing/Spring launch/Exports")]), "design");
    expect(choices[0]).toMatchObject({ path: "/Marketing/Spring launch/Exports", node: { id: "exports" } });
    expect(choices.some((choice) => choice.path.includes(".design"))).toBe(false);
    expect(choices.filter((choice) => choice.path.toLowerCase() === "/marketing/spring launch/exports")).toHaveLength(1);
  });

  it("never offers a folder inside a design marked by its design.json", () => {
    const marked = [
      ...base,
      node("posts", "root", "Social posts", "folder", "/Marketing/Social posts"),
      node("manifest", "posts", "design.json", "file", "/Marketing/Social posts/design.json"),
      node("assets", "posts", "assets", "folder", "/Marketing/Social posts/assets"),
      node("plain", "root", "Mockups", "folder", "/Marketing/Mockups"),
    ];
    const paths = saveFolderChoices(tree(marked), "design").map((choice) => choice.path);
    expect(paths).toContain("/Marketing/Mockups");
    expect(paths.some((path) => path.startsWith("/Marketing/Social posts"))).toBe(false);
  });

  it("offers only folders the person can put files in", () => {
    const paths = (canSaveIn: (id: string) => boolean) => saveFolderChoices(tree(base), "design", (folder) => canSaveIn(folder.id)).map((choice) => choice.path);
    expect(paths(() => false)).toEqual([]);
    expect(paths((id) => id === "spring")).toEqual(["/Marketing/Spring launch/exports", "/Marketing/Spring launch"]);
  });

  it("has nothing for a design it doesn't know", () => {
    expect(saveFolderChoices(tree(base), "gone")).toEqual([]);
  });

  describe("for a design somebody shared with this person", () => {
    /** A private root's id is a version-8 UUID. */
    const MINE = "22222222-2222-8222-8222-222222222221";
    const mine = [
      node(MINE, null, "Private", "folder", "/Private", MINE),
      node("notes", MINE, "Notes", "folder", "/Private/Notes", MINE),
    ];
    const paths = (nodes: StorageNode[], canSaveIn?: (folder: { id: string }) => boolean) =>
      saveFolderChoices(tree([...base, ...mine, ...nodes]), "offer", canSaveIn).map((choice) => [choice.path, choice.node?.id ?? `new in ${choice.parent?.id}`]);
    const own = [
      ["/Private/exports", `new in ${MINE}`],
      ["/Private", MINE],
      ["/Private/Notes", "notes"],
    ];

    it("offers their own Private when the design was shared by itself", () => {
      // The folder it is in is the sharer's, so it isn't in this person's tree.
      expect(paths([node("offer", "sharers", "Offer", "folder", "/Shared with you/Offer", "theirs")])).toEqual(own);
    });

    it("offers the folder that was shared first, where they can change it", () => {
      const shared = [node("pitch", "sharers", "Pitch", "folder", "/Shared with you/Pitch", "theirs"), node("offer", "pitch", "Offer", "folder", "/Shared with you/Pitch/Offer", "theirs")];
      expect(paths(shared)).toEqual([["/Shared with you/Pitch/exports", "new in pitch"], ["/Shared with you/Pitch", "pitch"], ["/Private", MINE], ["/Private/Notes", "notes"]]);
      expect(paths(shared, (folder) => folder.id !== "pitch")).toEqual(own);
    });
  });
});

describe("copy as HTML", () => {
  it("copies sanitized artboards after the kit's variables", () => {
    const html = htmlForCopy(
      [{ html: '<div data-artboard data-oid="k3f9x2ab" style="width: 100px; height: 100px;"><script>alert(1)</script><p data-oid="a1b2c3" onclick="x()">Hi</p></div>' }],
      ":root, :host {\n  --brand-primary: #4338CA;\n}\n",
    );
    expect(html.startsWith("<style>\n:root, :host {")).toBe(true);
    expect(html).toContain("--brand-primary: #4338CA;");
    expect(html).toContain("Hi</p>");
    expect(html).not.toContain("<script");
    expect(html).not.toContain("onclick");
  });

  it("leaves the style out without a kit", () => {
    expect(htmlForCopy([{ html: '<div data-artboard data-oid="k3f9x2ab" style="width: 10px;"></div>' }], "")).not.toContain("<style>");
  });

  it("copies picked layers in the order they stand in, each with what is inside it", () => {
    const tree = parseArtboard(
      '<div data-artboard data-oid="k3f9x2ab" style="width: 100px; height: 100px;"><p data-oid="aaa111">One</p><div data-oid="bbb222"><p data-oid="ccc333">In it</p></div><p data-oid="ddd444">Last</p></div>',
    );
    const html = layersForCopy(tree, ["ddd444", "bbb222"], ":root { --brand-primary: #4338CA; }");
    expect(html.startsWith("<style>")).toBe(true);
    expect(html).not.toContain("One");
    expect(html.indexOf("In it")).toBeGreaterThan(0);
    expect(html.indexOf("In it")).toBeLessThan(html.indexOf("Last"));
    expect(html).not.toContain("data-artboard");
  });
});
