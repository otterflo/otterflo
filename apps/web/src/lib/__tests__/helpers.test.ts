import { describe, expect, it } from "vitest";
import { mediaTypeFromName, previewKind } from "@/lib/files/media-types";
import { authorLabel, firstName } from "@/lib/storage/authors";
import { nameProblem, nextFreeName } from "@/lib/tree/names";

describe("names", () => {
  it("follows the storage rules", () => {
    expect(nameProblem("plan.md")).toBeNull();
    expect(nameProblem("Café notes")).toBeNull();
    expect(nameProblem("")).not.toBeNull();
    expect(nameProblem(".")).not.toBeNull();
    expect(nameProblem("..")).not.toBeNull();
    expect(nameProblem("a/b")).not.toBeNull();
    expect(nameProblem("a\0b")).not.toBeNull();
    expect(nameProblem("a".repeat(255))).toBeNull();
    expect(nameProblem("a".repeat(256))).not.toBeNull();
    // 255 bytes of UTF-8, not 255 characters: "é" is two bytes.
    expect(nameProblem("é".repeat(128))).not.toBeNull();
  });

  it("finds the next free name", () => {
    const taken = new Set(["report.pdf", "report 2.pdf", "notes"]);
    expect(nextFreeName("report.pdf", (n) => taken.has(n))).toBe("report 3.pdf");
    expect(nextFreeName("notes", (n) => taken.has(n))).toBe("notes 2");
    expect(nextFreeName("new.md", (n) => taken.has(n))).toBe("new.md");
    expect(nextFreeName(".env", (n) => n === ".env")).toBe(".env 2");
  });
});

describe("media types", () => {
  it("guesses from the extension", () => {
    expect(mediaTypeFromName("plan.md")).toBe("text/markdown");
    expect(mediaTypeFromName("Q4 pipeline.CSV")).toBe("text/csv");
    expect(mediaTypeFromName("logo.svg")).toBe("image/svg+xml");
    expect(mediaTypeFromName("Makefile")).toBe("application/octet-stream");
  });

  it("picks how a file can be shown", () => {
    expect(previewKind("plan.md")).toBe("text");
    expect(previewKind("data.json")).toBe("text");
    expect(previewKind("notes", "text/plain; charset=utf-8")).toBe("text");
    expect(previewKind("photo.png")).toBe("image");
    expect(previewKind("deck.pdf")).toBe("pdf");
    expect(previewKind("sheet.xlsx")).toBe("other");
    expect(previewKind("upload.bin", "application/octet-stream")).toBe("other");
    expect(previewKind("api.yaml", "application/octet-stream")).toBe("text");
  });
});

describe("authors", () => {
  it("names the agent and the person it worked for", () => {
    expect(authorLabel({ name: "Alex Morgan", agent: { id: "claude-code", name: "Claude Code" } })).toBe(
      "Claude Code for Alex",
    );
    expect(authorLabel({ name: "Alex Morgan", agent: null })).toBe("Alex Morgan");
    expect(authorLabel({ name: "Sam Brooks" })).toBe("Sam Brooks");
    expect(firstName("  Robin  Stone ")).toBe("Robin");
  });
});
