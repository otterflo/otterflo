import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { fileKind } from "../../file-kinds";
import { switchHint, ViewSwitch, viewKindOf, viewSwitchSpec } from "../view-switch";

/*
 * The bar's view switch (First Light, "File header (unified)"): two views named for the kind of
 * file. Only the names change from kind to kind; images, PDFs and files with no preview have none.
 */

/** The switch's two names for a file, as the editor panel picks it; null for none. */
function switchOf(name: string, mediaType?: string, options?: { task?: boolean }): string[] | null {
  const kind = fileKind(name, mediaType);
  const view = viewKindOf(kind, options);
  return view ? viewSwitchSpec(view, kind).options.map((option) => option.label) : null;
}

describe("which view switch a file gets", () => {
  it("gives a page Page | Markdown and a task file Task | Markdown", () => {
    expect(switchOf("Launch plan.md")).toEqual(["Page", "Markdown"]);
    expect(switchOf("COPV-18 Write the onboarding guide.md", undefined, { task: true })).toEqual(["Task", "Markdown"]);
  });

  it("gives a CSV Table | CSV and a TSV Table | TSV", () => {
    expect(switchOf("social-videos.csv")).toEqual(["Table", "CSV"]);
    expect(switchOf("rate card.tsv")).toEqual(["Table", "TSV"]);
  });

  it("gives a design Design | HTML", () => {
    expect(viewSwitchSpec("design").options.map((option) => option.label)).toEqual(["Design", "HTML"]);
  });

  it("gives plain text and code View | Edit, with the eye and the pencil", () => {
    for (const name of ["tokens.json", "deploy.yaml", "Cargo.toml", "notes.txt", "index.ts", "Makefile"]) {
      expect(switchOf(name, name === "Makefile" ? undefined : "text/plain")).toEqual(["View", "Edit"]);
    }
    expect(viewSwitchSpec("text").options.map((option) => Boolean(option.icon))).toEqual([true, true]);
  });

  it("gives images, PDFs, spreadsheets and files with no preview none", () => {
    expect(switchOf("hero.png", "image/png")).toBeNull();
    expect(switchOf("contract.pdf", "application/pdf")).toBeNull();
    expect(switchOf("forecast.xlsx")).toBeNull();
    expect(switchOf("archive.zip", "application/zip")).toBeNull();
  });

  it("opens every file on its first view, the rich one: the page, the table, the canvas, View", () => {
    for (const kind of ["page", "task", "sheet", "design", "text"] as const) expect(viewSwitchSpec(kind).options[0].value).toBe("rich");
  });

  it("flips pages, tasks and designs with ⇧⌘M, and says where the key goes", () => {
    expect(viewSwitchSpec("page").shortcut).toBe("shift+mod+m");
    expect(viewSwitchSpec("task").shortcut).toBe("shift+mod+m");
    expect(viewSwitchSpec("design").shortcut).toBe("shift+mod+m");
    expect(viewSwitchSpec("sheet").shortcut).toBeUndefined();
    expect(viewSwitchSpec("text").shortcut).toBeUndefined();
    expect(switchHint(viewSwitchSpec("page"), "rich")).toBe("Show the Markdown");
    expect(switchHint(viewSwitchSpec("page"), "source")).toBe("Back to the page");
    expect(switchHint(viewSwitchSpec("design"), "source")).toBe("Back to the design");
  });
});

describe("the switch as drawn", () => {
  it("is the kit's segmented tabs at 24, its two views in order, the one in view selected", () => {
    const html = renderToStaticMarkup(createElement(ViewSwitch, { spec: viewSwitchSpec("text"), value: "rich", onChange: () => {} }));
    expect(html).toContain('data-size="sm"');
    expect(html).toContain('aria-label="View or edit"');
    expect(html.indexOf(">View<")).toBeLessThan(html.indexOf(">Edit<"));
    const view = /<button[^>]*>(?:(?!<\/button>).)*View<\/button>/.exec(html)?.[0] ?? "";
    expect(view).toContain('aria-selected="true"');
  });
});
