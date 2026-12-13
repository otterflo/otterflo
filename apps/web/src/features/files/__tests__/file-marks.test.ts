import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { ItemIcon } from "@/features/icons/item-icon";
import { FileIcon } from "../file-icon";
import { FILE_EXTENSIONS } from "../file-icon-kind";
import { NodeIcon } from "../node-icon";

describe("file type marks in the workspace", () => {
  it("draws a recognizable glyph for each group, including the neutral fallback", () => {
    for (const [kind, suffixes] of Object.entries(FILE_EXTENSIONS)) {
      if (kind === "task" || kind === "project") continue;
      const name = "Sample." + (suffixes[0] ?? "unlisted");
      const html = renderToStaticMarkup(createElement(FileIcon, { name, className: "size-3.5" }));
      expect(html).toContain('data-kind="' + kind + '"');
      expect(html).toMatch(/<(path|rect|circle) /);
      expect(html).toContain("size-3.5");
    }
  });

  it("uses workspace roles before file extensions and preserves live task status", () => {
    const icon = (role: "task" | "project" | "projectFolder" | "design", status?: "done") =>
      renderToStaticMarkup(createElement(NodeIcon, { role, status, name: "Example.md" }));
    expect(icon("task")).toContain('data-kind="task"');
    expect(icon("task", "done")).not.toContain("first-light-file-icon");
    expect(icon("project")).toContain('data-kind="project"');
    expect(icon("projectFolder")).toContain('data-kind="project"');
    expect(icon("design")).toContain('data-kind="design"');
  });

  it("keeps a personal icon and restores automatic detection on removal", () => {
    const fallback = createElement(FileIcon, { name: "Presentation.pptx" });
    const render = (icon: string | null) => renderToStaticMarkup(createElement(ItemIcon, { icon, fallback }));
    expect(render("🦦")).toContain("🦦");
    expect(render("icon:of-seo:blue")).toContain('data-name="seo"');
    expect(render("icon:star:red")).not.toContain("first-light-file-icon");
    expect(render(null)).toContain('data-kind="slides"');
  });

  it("uses the same project drawing in the tree and tabs without the blue folder fill", () => {
    const render = (role: "projectFolder" | "projects" | "project" | "tasks" | "folder") =>
      renderToStaticMarkup(createElement(NodeIcon, { role, name: "Project", className: "size-3.5" }));
    const mark = render("projectFolder");
    expect(mark).toBe(render("project"));
    expect(mark).toContain("size-3.5");
    expect(mark).not.toContain("fill-folder");
    for (const role of ["projects", "tasks", "folder"] as const) {
      expect(render(role)).not.toContain('data-kind="project"');
    }
  });
});

