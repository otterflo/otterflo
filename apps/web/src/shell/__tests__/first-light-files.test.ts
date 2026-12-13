import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, describe, expect, it, vi } from "vitest";
import { fileIconKind } from "@/features/files/file-icon-kind";
import { FirstLightFiles } from "../first-light-files";
import { FirstLightGallery } from "../first-light-gallery";

afterEach(() => vi.unstubAllGlobals());

describe("First Light file icons", () => {
  it("opens directly from the gallery and previews the same file in the sidebar and tab", () => {
    vi.stubGlobal("location", { hash: "#file-icons" });
    const page = renderToStaticMarkup(createElement(FirstLightGallery));
    expect(page).toContain('href="#file-icons" aria-current="page"');
    const preview = renderToStaticMarkup(createElement(FirstLightFiles)).split('aria-label="File icon examples"')[0];
    expect(preview).toContain('value="Launch brief.md"');
    expect(preview).toMatch(/data-kind="md"[^>]*width="16" height="16"/);
    expect(preview).toMatch(/data-kind="md"[^>]*width="14" height="14"/);
  });

  it("shows six ordered groups and gives each file type a matching sample name", () => {
    const page = renderToStaticMarkup(createElement(FirstLightFiles));
    const groups = [...page.matchAll(/<section[^>]*>(.*?)<\/section>/gs)].map(([, section]) => {
      const examples = [...section.matchAll(/<button[^>]*title="([^"]+)"[^>]*><svg[^>]*data-kind="([^"]+)"/g)];
      return examples.map(([, name, kind]) => {
        if (kind !== "task" && kind !== "project") expect(fileIconKind(name), name).toBe(kind);
        return kind;
      });
    });
    expect(groups).toEqual([
      ["md", "text", "document", "pdf", "slides", "ebook", "note", "form"],
      ["csv", "spreadsheet", "database", "data", "json", "xml", "notebook", "chart"],
      ["image", "vector", "design", "photo", "video", "audio", "subtitles", "animation"],
      ["code", "javascript", "typescript", "python", "html", "css", "terminal", "config"],
      ["archive", "package", "disk", "font", "model", "cad", "app", "binary"],
      ["email", "calendar", "contact", "link", "task", "project", "lock", "file"],
    ]);
  });
});
