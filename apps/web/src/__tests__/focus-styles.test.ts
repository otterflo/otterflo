import { Tabs, TabsList, TabsTrigger } from "@otterflo/ui/components/tabs";
import { TreeRow } from "@otterflo/ui/components/tree";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";

// The kit's stylesheet and components as text. Read from disk: the test runner hands CSS imports over empty.
const fs = "node:fs";
const { readFileSync, readdirSync } = (await import(/* @vite-ignore */ fs)) as {
  readFileSync: (path: URL, encoding: "utf8") => string;
  readdirSync: (path: URL) => string[];
};
const kit = new URL("../../../../packages/ui/src/", import.meta.url);
const css = readFileSync(new URL("styles/globals.css", kit), "utf8");
const components = readdirSync(new URL("components/", kit))
  .filter((name) => name.endsWith(".tsx"))
  .map((name) => ({ name, source: readFileSync(new URL(`components/${name}`, kit), "utf8") }));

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

  it("gives every active or selected look a focus shade of its own wherever focus sets that property", () => {
    // Tailwind writes `data-active:` and `data-selected:` after `focus-visible:` at the same
    // specificity, so without a combined variant the active look hides keyboard focus.
    const missing: string[] = [];
    for (const { name, source } of components) {
      for (const [, classes] of source.matchAll(/"([^"]*focus-visible:[^"]*)"/g)) {
        for (const property of ["bg", "border", "text"]) {
          if (!new RegExp(`(^|[\\s:])focus-visible:${property}-`).test(classes!)) continue;
          for (const state of ["data-active", "data-selected"]) {
            if (!new RegExp(`(^|[\\s:])${state}:${property}-`).test(classes!)) continue;
            const combined = new RegExp(`${state}:focus-visible:${property}-|focus-visible:${state}:${property}-`).test(classes!);
            if (!combined) missing.push(`${name}: ${state} ${property}`);
          }
        }
      }
    }
    expect(missing).toEqual([]);
  });

  it("shows focus on the open tab, in the segmented and the line tabs", () => {
    for (const variant of ["default", "line"] as const) {
      const html = renderToStaticMarkup(
        createElement(Tabs, { value: "a" }, createElement(TabsList, { variant }, createElement(TabsTrigger, { value: "a" }, "Preview"))),
      );
      expect(html, variant).toMatch(variant === "default" ? /data-active:focus-visible:bg-tint/ : /data-active:focus-visible:border-primary-hover/);
    }
  });

  it("darkens a selected tree row on keyboard focus instead of keeping its fill", () => {
    const html = renderToStaticMarkup(createElement(TreeRow, { selected: true, children: "plan.md" }));
    expect(html).toContain("focus-visible:bg-tint-hover");
    expect(html).not.toMatch(/focus-visible:bg-tint(?!-)/);
  });
});
