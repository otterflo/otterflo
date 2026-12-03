import { describe, expect, it } from "vitest";
import {
  defaultSaveFolder,
  dispositionName,
  downloadName,
  exportFileNames,
  folderLabel,
  formatHint,
  outputSize,
  outputSizeLabel,
  saveLabel,
  savedFileCount,
} from "../files";

const design = { designName: "social-posts.design", artboardNames: ["Instagram post", "LinkedIn post", "Story"] };

describe("export file names", () => {
  it("names images after their artboards, with the scale before the extension", () => {
    expect(exportFileNames({ ...design, format: "png", scale: 1 })).toEqual(["Instagram post.png", "LinkedIn post.png", "Story.png"]);
    expect(exportFileNames({ ...design, format: "png", scale: 2 })).toEqual(["Instagram post@2x.png", "LinkedIn post@2x.png", "Story@2x.png"]);
    expect(exportFileNames({ ...design, format: "jpg", scale: 3 })[0]).toBe("Instagram post@3x.jpg");
  });

  it("never scales an SVG's name", () => {
    expect(exportFileNames({ ...design, format: "svg", scale: 2 })[2]).toBe("Story.svg");
  });

  it("makes one PDF or deck named after the design", () => {
    expect(exportFileNames({ ...design, format: "pdf", scale: 2 })).toEqual(["social-posts.pdf"]);
    expect(exportFileNames({ ...design, format: "slides", scale: 1 })).toEqual(["social-posts.pptx"]);
    expect(exportFileNames({ designName: "Social posts", artboardNames: ["Story"], format: "pdf", scale: 1 })).toEqual(["Social posts.pdf"]);
  });

  it('adds " 2" when a name is taken, in the folder or by the same export', () => {
    const taken = new Set(["story.png"]);
    expect(exportFileNames({ designName: "a.design", artboardNames: ["Story", "Story"], format: "png", scale: 1 }, (name) => taken.has(name.toLowerCase()))).toEqual([
      "Story 2.png",
      "Story 3.png",
    ]);
  });

  it("keeps names file-safe", () => {
    expect(exportFileNames({ designName: "a.design", artboardNames: ["Q4 / Q1", "  "], format: "png", scale: 1 })).toEqual(["Q4 Q1.png", "Artboard.png"]);
  });

  it("downloads one image, a zip of several, or the PDF", () => {
    expect(downloadName({ ...design, format: "png", scale: 2 })).toBe("social-posts.zip");
    expect(downloadName({ ...design, artboardNames: ["Story"], format: "png", scale: 2 })).toBe("Story@2x.png");
    expect(downloadName({ ...design, format: "pdf", scale: 1 })).toBe("social-posts.pdf");
  });

  it("counts the files Save writes", () => {
    expect(savedFileCount("png", 3)).toBe(3);
    expect(savedFileCount("pdf", 3)).toBe(1);
    expect(savedFileCount("slides", 3)).toBe(1);
    expect(saveLabel("png", 3)).toBe("Save 3 files");
    expect(saveLabel("pdf", 3)).toBe("Save 1 file");
  });

  it("says what each format makes", () => {
    expect(formatHint("slides", 3)).toBe("Slides: one artboard per slide");
    expect(formatHint("pdf", 3)).toBe("PDF: one page per artboard");
    expect(formatHint("png", 1)).toBe("PNG: one file");
  });
});

describe("output sizes", () => {
  it("multiplies by the scale, except SVG", () => {
    expect(outputSize({ width: 1080, height: 1080 }, "png", 2)).toEqual({ width: 2160, height: 2160 });
    expect(outputSize({ width: 1080, height: 1080 }, "svg", 3)).toEqual({ width: 1080, height: 1080 });
    expect(outputSize({ width: 1080, height: null }, "png", 2)).toBeNull();
  });

  it("shows one size, or how many more there are", () => {
    expect(outputSizeLabel([{ width: 1080, height: 1080 }], "png", 2)).toBe("2160×2160");
    expect(outputSizeLabel([{ width: 1080, height: 1080 }, { width: 1080, height: 1080 }], "jpg", 1)).toBe("1080×1080");
    expect(
      outputSizeLabel(
        [
          { width: 1080, height: 1080 },
          { width: 1200, height: 627 },
          { width: 1080, height: 1920 },
        ],
        "png",
        2,
      ),
    ).toBe("2160×2160 +2 sizes");
    expect(outputSizeLabel([{ width: 1920, height: 1080 }], "slides", 2)).toBe("16:9");
    expect(outputSizeLabel([{ width: null, height: null }], "png", 2)).toBe("");
  });
});

describe("save folders and downloads", () => {
  it("saves beside the design, in exports", () => {
    expect(defaultSaveFolder("/Marketing/Spring launch/social-posts.design")).toBe("/Marketing/Spring launch/exports");
    expect(folderLabel("/Marketing/Spring launch/exports")).toBe("Spring launch/exports");
    expect(folderLabel("/Marketing")).toBe("Marketing");
  });

  it("reads the name from Content-Disposition", () => {
    expect(dispositionName('attachment; filename="Story@2x.png"')).toBe("Story@2x.png");
    expect(dispositionName("attachment; filename*=UTF-8''Caf%C3%A9.png; filename=\"Cafe.png\"")).toBe("Café.png");
    expect(dispositionName("attachment; filename=deck.pptx")).toBe("deck.pptx");
    expect(dispositionName(null)).toBeNull();
  });
});
