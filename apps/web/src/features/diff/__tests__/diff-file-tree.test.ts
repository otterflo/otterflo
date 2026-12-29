import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { summarize } from "@otterflo/diff";
import { BRANCH_FILES } from "@/features/github/changes/fixtures";
import { buildTree, DiffFileTree, type DiffFileTreeProps, type TreeNode } from "../diff-file-tree";

const files = BRANCH_FILES.map(summarize);
const render = (props: Partial<DiffFileTreeProps> & Pick<DiffFileTreeProps, "variant">) =>
  renderToStaticMarkup(createElement(DiffFileTree, { files, activePath: null, onSelect: () => undefined, ...props })).replaceAll("<!-- -->", "");

const names = (nodes: TreeNode[], depth = 0): string[] =>
  nodes.flatMap((node) => [`${"  ".repeat(depth)}${node.name}`, ...(node.kind === "folder" ? names(node.children, depth + 1) : [])]);

describe("the tree", () => {
  it("joins a chain of single folders, lists folders first, each by name", () => {
    expect(names(buildTree(files))).toEqual([
      "docs",
      "  rate-limits.md",
      "public",
      "  logo.png",
      "src/middleware",
      "  __tests__",
      "    rate-limit.spec.ts",
      "  rate-limit.ts",
      "CHANGELOG.md",
      "pnpm-lock.yaml",
    ]);
  });

  it("fills the picked file gray, never bolder, and dots the files new to you", () => {
    const html = render({ variant: "tree", activePath: "src/middleware/rate-limit.ts", newToYou: new Set(["docs/rate-limits.md", "CHANGELOG.md"]) });
    expect(html.match(/aria-current="true"/g)).toHaveLength(1);
    expect(html).toMatch(/aria-current="true"[^>]*aria-label="src\/middleware\/rate-limit.ts"/);
    expect(html).not.toMatch(/font-(medium|semibold|bold)/);
    expect(html.split('aria-label="New to you"').length - 1).toBe(2);
  });

  it("puts each file under its folder, and says of a folder whether it is open", () => {
    const html = render({ variant: "tree" });
    const left = (name: string) => Number(new RegExp(`style="padding-left:(\\d+)px"(?:(?!padding-left).)*?>${name}<`).exec(html)![1]);
    expect(left("rate-limits.md") - left("docs")).toBe(37);
    expect(left("__tests__") - left("src/middleware")).toBe(16);
    expect(html.match(/<button[^>]*aria-expanded="true"/g)).toHaveLength(4);
  });
});

describe("the list", () => {
  it("has the folder under the name, and checks the boxes of what was viewed", () => {
    const html = render({
      variant: "list",
      onToggleViewed: () => undefined,
      viewed: { "CHANGELOG.md": { viewed: true, stale: false }, "docs/rate-limits.md": { viewed: true, stale: true } },
    });
    const box = (path: string) => new RegExp(`<[^>]*aria-label="Viewed ${path}"[^>]*>`).exec(html)![0];
    expect(box("CHANGELOG.md")).toContain('aria-checked="true"');
    // Changed since it was viewed: unchecked again, and it says why.
    expect(box("docs/rate-limits.md")).toContain('aria-checked="false"');
    expect(box("docs/rate-limits.md")).toContain('title="Changed since you viewed it"');
    expect(html.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ")).toContain("rate-limit.ts +10 −3 src/middleware");
  });

  it("has no boxes without onToggleViewed", () => {
    expect(render({ variant: "list" })).not.toContain('role="checkbox"');
  });
});
