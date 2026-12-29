import { describe, expect, it } from "vitest";
import { emptyTree, loadTree } from "@/lib/tree/tree-state";
import type { TreeNode } from "@/lib/tree/tree-state";
import { encodePath, imageSource, relativePath, resolvePath } from "../paths";

const node = (id: string, name: string, parentId: string | null, kind: "file" | "folder" = "file"): TreeNode =>
  ({ id, name, parentId, kind, rootId: "m", path: "", version: 1 }) as unknown as TreeNode;

const tree = loadTree(emptyTree, {
  full: true,
  cursor: "1",
  removed: [],
  nodes: [
    node("m", "Marketing", null, "folder"),
    node("plan", "launch-plan.md", "m"),
    node("banner", "launch banner.png", "m"),
    node("launch", "launch", "m", "folder"),
    node("pricing", "pricing-page.md", "launch"),
    node("s", "Sales", null, "folder"),
    node("notes", "call-notes.md", "s"),
  ],
} as never);

const policy = { origins: ["http://app.example", "http://storage.example"] };
const base = "http://app.example";

describe("page paths", () => {
  it("writes links relative to the page, across team folders too", () => {
    expect(relativePath("/Marketing/launch-plan.md", "/Marketing/launch/pricing-page.md")).toBe("launch/pricing-page.md");
    expect(relativePath("/Marketing/launch/pricing-page.md", "/Marketing/launch-plan.md")).toBe("../launch-plan.md");
    expect(relativePath("/Marketing/launch-plan.md", "/Sales/call-notes.md")).toBe("../Sales/call-notes.md");
    expect(encodePath("../My notes/a b.md")).toBe("../My%20notes/a%20b.md");
  });

  it("reads relative links back, and leaves URLs alone", () => {
    expect(resolvePath("/Marketing/launch-plan.md", "launch/pricing-page.md")).toBe("/Marketing/launch/pricing-page.md");
    expect(resolvePath("/Marketing/launch-plan.md", "../Sales/call-notes.md#top")).toBe("/Sales/call-notes.md");
    expect(resolvePath("/Marketing/launch-plan.md", "launch%20banner.png")).toBe("/Marketing/launch banner.png");
    expect(resolvePath("/Marketing/launch-plan.md", "../../../etc/passwd")).toBeNull();
    expect(resolvePath("/Marketing/launch-plan.md", "https://example.com/a.png")).toBeNull();
    expect(resolvePath("/Marketing/launch-plan.md", "javascript:alert(1)")).toBeNull();
    expect(resolvePath("/Marketing/launch-plan.md", "//evil.example/x.png")).toBeNull();
  });
});

describe("images in a page", () => {
  it("reads a relative image through storage, as a file in the tree", () => {
    const source = imageSource("launch%20banner.png", "/Marketing/launch-plan.md", tree, policy, base);
    expect(source).toMatchObject({ kind: "file", node: { id: "banner" } });
    expect(imageSource("missing.png", "/Marketing/launch-plan.md", tree, policy, base)).toEqual({
      kind: "missing",
      label: "/Marketing/missing.png",
    });
  });

  it("reads the image beside a page in a folder somebody shared", () => {
    const shared = loadTree(tree, {
      full: false,
      cursor: "2",
      removed: [],
      nodes: [
        { ...node("pitch", "Pitch", "sharers", "folder"), path: "/Shared with you/Pitch" },
        { ...node("photo", "photo.png", "pitch"), path: "/Shared with you/Pitch/photo.png" },
      ],
    } as never);
    expect(imageSource("photo.png", "/Shared with you/Pitch/plan.md", shared, policy, base)).toMatchObject({ kind: "file", node: { id: "photo" } });
  });

  it("never loads a remote image: it becomes a link showing its host", () => {
    expect(imageSource("https://evil.example/collect?d=secret", "/Marketing/launch-plan.md", tree, policy, base)).toEqual({
      kind: "link",
      href: "https://evil.example/collect?d=secret",
      host: "evil.example",
    });
  });

  it("loads images from the app and storage, and drops javascript: sources", () => {
    expect(imageSource("http://storage.example/v1/nodes/n1/content", "/Marketing/a.md", tree, policy, base)).toEqual({
      kind: "url",
      src: "http://storage.example/v1/nodes/n1/content",
    });
    expect(imageSource("javascript:alert(1)", "/Marketing/a.md", tree, policy, base).kind).toBe("missing");
  });
});
