import { describe, expect, it } from "vitest";
import { FILE_EXTENSIONS, fileIconKind } from "../file-icon-kind";
import { fileKind } from "../file-kinds";

describe("fileIconKind", () => {
  it("assigns every extension exactly once and recognizes it in any case", () => {
    const seen = new Set<string>();
    for (const [kind, suffixes] of Object.entries(FILE_EXTENSIONS)) {
      for (const suffix of suffixes) {
        expect(suffix).toMatch(/^[a-z0-9+_-]+(?:\.[a-z0-9+_-]+)?$/);
        expect(seen.has(suffix), suffix).toBe(false);
        seen.add(suffix);
        expect(fileIconKind(`Report.final.${suffix.toUpperCase()}`), suffix).toBe(kind);
      }
    }
  });

  it("keeps marker names ordinary unless the tree supplies their role", () => {
    expect(fileIconKind("task.md")).toBe("md");
    expect(fileIconKind("/Ops/Holiday drop/project.MD")).toBe("md");
    expect(fileIconKind("design.json")).toBe("json");
    expect(fileIconKind("Gift guide.design")).toBe("design");
    expect(fileIconKind("project")).toBe("file");
    expect(fileIconKind("task")).toBe("file");
  });

  it("recognizes common filenames, dotfiles and both styles of path", () => {
    expect(fileIconKind("C:\\Team.v2\\Q2 SALES.XLSX ")).toBe("spreadsheet");
    expect(fileIconKind("/build/Dockerfile.dev")).toBe("config");
    expect(fileIconKind("Makefile")).toBe("code");
    expect(fileIconKind(".env.production.local")).toBe("config");
    expect(fileIconKind(".gitignore")).toBe("config");
    expect(fileIconKind(".bashrc")).toBe("terminal");
    expect(fileIconKind(".notes.md")).toBe("md");
    expect(fileIconKind("readme")).toBe("text");
    expect(fileIconKind("package-lock.json")).toBe("lock");
    expect(fileIconKind("pnpm-lock.yaml")).toBe("lock");
  });

  it("prefers compound names and preserves wrapped archives", () => {
    expect(fileIconKind("Diagram.drawio.svg")).toBe("chart");
    expect(fileIconKind("Layout.excalidraw.json")).toBe("design");
    expect(fileIconKind("loading.lottie.json")).toBe("animation");
    expect(fileIconKind("Book.fb2.zip")).toBe("ebook");
    expect(fileIconKind("snapshot.TAR.GZ.GPG")).toBe("archive");
    expect(fileIconKind("export.7z.001")).toBe("archive");
    expect(fileIconKind("invoice.zip.enc")).toBe("archive");
    expect(fileIconKind("invoice.pdf.enc")).toBe("lock");
    expect(fileIconKind("index.d.ts")).toBe("typescript");
    expect(fileIconKind("video.ts", "video/mp2t")).toBe("video");
    expect(fileIconKind("slides.pptx", "application/zip")).toBe("slides");
    expect(fileIconKind("Readme.md", "text/plain")).toBe("md");
  });

  it("uses specific MIME types before broad families when the suffix gives no answer", () => {
    const samples = {
      " TEXT/MARKDOWN ; charset=UTF-8": "md",
      "text/tab-separated-values": "csv",
      "application/pdf": "pdf",
      "application/vnd.openxmlformats-officedocument.wordprocessingml.document": "document",
      "application/vnd.openxmlformats-officedocument.presentationml.presentation": "slides",
      "application/vnd.ms-excel": "spreadsheet",
      "application/vnd.google-apps.form": "form",
      "application/vnd.sqlite3": "database",
      "application/epub+zip": "ebook",
      "application/x-ipynb+json": "notebook",
      "application/problem+json": "json",
      "application/atom+xml": "xml",
      "application/x-7z-compressed": "archive",
      "application/wasm": "binary",
      "application/xhtml+xml": "html",
      "text/css": "css",
      "application/javascript": "javascript",
      "text/x-python": "python",
      "text/x-shellscript": "terminal",
      "image/svg+xml": "vector",
      "image/vnd.adobe.photoshop": "design",
      "image/x-nikon-nef": "photo",
      "image/gif": "animation",
      "image/avif": "image",
      "audio/opus": "audio",
      "video/quicktime": "video",
      "model/gltf+json": "model",
      "font/woff2": "font",
      "message/rfc822": "email",
      "text/calendar": "calendar",
      "text/vcard": "contact",
      "text/uri-list": "link",
      "text/vtt": "subtitles",
      "text/plain": "text",
    };
    for (const [mediaType, kind] of Object.entries(samples)) {
      expect(fileIconKind("download", mediaType), mediaType).toBe(kind);
      expect(fileIconKind("download.unknown", mediaType), mediaType).toBe(kind);
    }
  });

  it("uses the fallback for unrecognized files, even when their name looks like a JS property", () => {
    for (const name of ["", "Untitled", "/docs.csv/untitled", "report.", "report.unknown", "entry.constructor", "__proto__", ".private"]) {
      expect(fileIconKind(name), name).toBe("file");
      expect(fileIconKind(name, "application/octet-stream"), name).toBe("file");
    }
    expect(fileIconKind("unknown", null)).toBe("file");
  });

  it("does not grant preview or editing support based on an icon", () => {
    expect(fileIconKind("manual.docx")).toBe("document");
    expect(fileKind("manual.docx")).toBe("other");
    expect(fileIconKind("sales.xlsm")).toBe("spreadsheet");
    expect(fileKind("sales.xlsm")).toBe("other");
    expect(fileIconKind("plan.tsv")).toBe("csv");
    expect(fileKind("plan.tsv")).toBe("tsv");
  });
});
