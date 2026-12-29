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

  it("shows the keyboard on a toast with a stronger edge, not with its library's black ring", () => {
    const toast = components.find(({ name }) => name === "sonner.tsx")!.source;
    // Marked important: the library's rule is outside every layer.
    expect(toast).toContain("focus-visible:shadow-[0_0_0_1px_var(--border-focus),var(--toast-shadow)]!");
  });

  it("keeps focus visible where a control only sets a hover look", () => {
    expect(css).toMatch(/\[class\*="hover:underline"\]:focus-visible \{\s*text-decoration-line: underline;/);
    expect(css).toMatch(/\[class\*="hover:bg-accent"\]:focus-visible \{\s*background-color: var\(--accent\);/);
  });

  it("has a focus shade one step from the fill of a main button, a selected row, a picked segment and a tag, in light and dark", () => {
    for (const mode of [":root", ".dark"]) {
      for (const fill of ["--primary", "--secondary", "--selected", "--selected-row", "--segment", "--tint"]) {
        const focus = token(mode, `${fill}-hover`);
        expect(focus, `${mode} ${fill}`).toMatch(/^#[0-9a-f]{6}$/);
        expect(focus, `${mode} ${fill}`).not.toBe(token(mode, fill));
      }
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
      expect(html, variant).toMatch(variant === "default" ? /data-active:focus-visible:bg-segment-hover/ : /data-active:focus-visible:border-primary-hover/);
    }
  });

  it("darkens a selected tree row on keyboard focus instead of keeping its fill", () => {
    const html = renderToStaticMarkup(createElement(TreeRow, { selected: true, children: "plan.md" }));
    // The row's ground is `--row`: the selected color, and on focus that color a step darker.
    expect(html).toContain("bg-(--row)");
    expect(html).toContain("[--row:var(--row-picked)]");
    expect(html).toContain("focus-visible:[--row:color-mix(in_oklab,var(--row-picked),var(--foreground)_5%)]");
    expect(html).not.toContain("hover:[--row:");
  });
});
