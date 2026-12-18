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

  it("tints the picked file, never bolder, and dots the files new to you", () => {
    const html = render({ variant: "tree", activePath: "src/middleware/rate-limit.ts", newToYou: new Set(["docs/rate-limits.md", "CHANGELOG.md"]) });
    expect(html).toContain('aria-selected="true"');
    expect(html.split('aria-selected="true"').length - 1).toBe(1);
    expect(html).toMatch(/aria-selected="true"[^>]*class="[^"]*bg-tint/);
    expect(html).not.toMatch(/aria-selected="true"[^>]*font-(medium|semibold|bold)/);
    expect(html.split('aria-label="New to you"').length - 1).toBe(2);
    // Indented 18 a level.
    expect(html).toContain('style="padding-left:40px"');
  });
});

describe("the list", () => {
  it("counts the viewed files and checks their boxes", () => {
    const html = render({
      variant: "list",
      onToggleViewed: () => undefined,
      viewed: { "CHANGELOG.md": { viewed: true, stale: false }, "docs/rate-limits.md": { viewed: true, stale: true } },
    });
    expect(html).toContain(`1 of ${files.length} viewed`);
    expect(html).toContain('aria-checked="true" aria-label="Viewed CHANGELOG.md"');
    // Changed since it was viewed: unchecked again.
    expect(html).toContain('aria-checked="false" aria-label="Viewed docs/rate-limits.md"');
    expect(html).toContain('role="progressbar"');
  });

  it("has no boxes without onToggleViewed", () => {
    expect(render({ variant: "list" })).not.toContain('role="checkbox"');
  });
});
