import { describe, expect, it } from "vitest";
import { fileIconColor } from "../file-icon";

describe("fileIconColor", () => {
  it("colors each file kind (docs/design.md, \"File icons\")", () => {
    expect(fileIconColor("social-videos.csv")).toBe("text-file-sheet");
    expect(fileIconColor("Budget.xlsx")).toBe("text-file-sheet");
    expect(fileIconColor("Press kit.pdf")).toBe("text-file-pdf");
    expect(fileIconColor("hero.png")).toBe("text-file-media");
    expect(fileIconColor("teaser.mp4")).toBe("text-file-media");
    expect(fileIconColor("jingle.mp3")).toBe("text-file-media");
    expect(fileIconColor("tokens.json")).toBe("text-file-code");
    expect(fileIconColor("pricing.js")).toBe("text-file-code");
  });

  it("leaves pages, text and other files to the color around them", () => {
    expect(fileIconColor("Launch plan.md")).toBeNull();
    expect(fileIconColor("notes.txt")).toBeNull();
    expect(fileIconColor("Makefile")).toBeNull();
    expect(fileIconColor("archive.zip")).toBeNull();
    expect(fileIconColor("data.bin")).toBeNull();
  });

  it("reads the media type when the name has no extension", () => {
    expect(fileIconColor("scan", "application/pdf")).toBe("text-file-pdf");
    expect(fileIconColor("photo", "image/jpeg")).toBe("text-file-media");
  });
});
