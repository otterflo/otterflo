import { TreeRow } from "@otterflo/ui/components/tree";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";

// The kit's stylesheet as text. Read from disk: the test runner hands CSS imports over empty.
const fs = "node:fs";
const { readFileSync } = (await import(/* @vite-ignore */ fs)) as { readFileSync: (path: URL, encoding: "utf8") => string };
const css = readFileSync(new URL("../../../../packages/ui/src/styles/globals.css", import.meta.url), "utf8");

/** The value of a custom property in the first block whose selector list starts with `selector`. */
function token(selector: string, name: string): string | undefined {
  const start = css.search(new RegExp(`^${selector.replace(".", "\\.")}[,\\s{]`, "m"));
  const block = css.slice(start, css.indexOf("\n}", start));
  return new RegExp(`${name}:\\s*([^;]+);`).exec(block)?.[1]?.trim();
}

describe("keyboard focus (docs/design.md: no rings, one shade darker)", () => {
  it("never lets the browser draw its focus ring", () => {
    expect(css).toMatch(/@layer base \{[\s\S]*:focus-visible \{\s*outline: none;/);
  });

  it("keeps focus visible where a control only sets a hover look", () => {
    expect(css).toMatch(/\[class\*="hover:underline"\]:focus-visible \{\s*text-decoration-line: underline;/);
    expect(css).toMatch(/\[class\*="hover:bg-accent"\]:focus-visible \{\s*background-color: var\(--accent\);/);
  });

  it("has a focus shade for selected rows, one step from the selected tint, in both themes", () => {
    for (const theme of [":root", ".dark"]) {
      const tint = token(theme, "--tint");
      const focus = token(theme, "--tint-hover");
      expect(focus, theme).toMatch(/^#[0-9a-f]{6}$/);
      expect(focus, theme).not.toBe(tint);
    }
  });

  it("darkens a selected tree row on keyboard focus instead of keeping its fill", () => {
    const html = renderToStaticMarkup(createElement(TreeRow, { selected: true, children: "plan.md" }));
    expect(html).toContain("focus-visible:bg-tint-hover");
    expect(html).not.toMatch(/focus-visible:bg-tint(?!-)/);
  });
});
