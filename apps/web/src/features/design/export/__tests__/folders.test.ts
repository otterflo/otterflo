import { describe, expect, it } from "vitest";
import type { StorageNode } from "@/lib/storage/types";
import { emptyTree, loadTree } from "@/lib/tree/tree-state";
import { htmlForCopy } from "../copy-html";
import { saveFolderChoices } from "../folders";

const author = { id: "u1", name: "Alex Morgan", agent: null } as unknown as StorageNode["updatedBy"];
const node = (id: string, parentId: string | null, name: string, kind: "folder" | "file", path: string): StorageNode => ({
  id,
  parentId,
  rootId: "root",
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

  it("has nothing for a design it doesn't know", () => {
    expect(saveFolderChoices(tree(base), "gone")).toEqual([]);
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
});
