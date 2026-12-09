import { describe, expect, it } from "vitest";
import { pageLines, previewKind, sheetCorner, withoutFrontMatter } from "../previews";

describe("previewKind", () => {
  const file = (name: string, mediaType: string | null = null) => ({ name, mediaType, kind: "file" as const });

  it("previews pages, sheets and images, and a design as its artboard", () => {
    expect(previewKind(file("brief.md"), 2_000)).toBe("page");
    expect(previewKind(file("notes.txt", "text/plain"), 2_000)).toBe("page");
    expect(previewKind(file("signups.csv"), 2_000)).toBe("sheet");
    expect(previewKind(file("budget.xlsx"), 2_000)).toBe("sheet");
    expect(previewKind(file("hero.png", "image/png"), 2_000)).toBe("image");
    expect(previewKind({ name: "Social posts", mediaType: null, kind: "design" }, null)).toBe("design");
  });

  it("shows the icon for other files, and for files too big for a glance", () => {
    expect(previewKind(file("pricing.pdf", "application/pdf"), 2_000)).toBe("icon");
    expect(previewKind(file("clip.mp4", "video/mp4"), 2_000)).toBe("icon");
    expect(previewKind(file("brief.md"), 5 * 1024 * 1024)).toBe("icon");
    expect(previewKind(file("hero.png", "image/png"), 50 * 1024 * 1024)).toBe("icon");
  });
});

describe("pageLines", () => {
  it("keeps headings and text, without Markdown's marks", () => {
    const text = [
      "# Spring launch brief",
      "",
      "Launch day: **Fri, Dec 25**",
      "",
      "## Goals",
      "- [ ] Grow signups by _20%_",
      "1. Ship the [landing page](https://acme.example/launch)",
      "> Keep it short",
      "",
      "```",
      "const hidden = true;",
      "```",
      "---",
      "<!-- a note for editors -->",
      "Plain `code` and ~~gone~~ words, file_name stays",
    ].join("\n");
    expect(pageLines(text)).toEqual([
      { kind: "heading", text: "Spring launch brief" },
      { kind: "text", text: "Launch day: Fri, Dec 25" },
      { kind: "heading", text: "Goals" },
      { kind: "text", text: "Grow signups by 20%" },
      { kind: "text", text: "Ship the landing page" },
      { kind: "text", text: "Keep it short" },
      { kind: "text", text: "Plain code and gone words, file_name stays" },
    ]);
  });

  it("takes out tags until none is left, and reads a long line's start only", () => {
    expect(pageLines("<<b>script>Hello</script> <i>there</i>")).toEqual([{ kind: "text", text: "Hello there" }]);
    expect(pageLines(`Start ${"x".repeat(5000)}`)[0]!.text).toHaveLength(2000);
  });

  it("stops at the most lines a glance shows", () => {
    expect(pageLines(Array.from({ length: 40 }, (_, index) => `Line ${index}`).join("\n\n"), 5)).toHaveLength(5);
    expect(pageLines(Array.from({ length: 40 }, (_, index) => `- Item ${index}`).join("\n"), 5)).toHaveLength(5);
  });
});

describe("sheetCorner", () => {
  it("takes the first rows and columns, each row as wide as the widest", () => {
    const rows = [
      ["Week", "Signups", "Source", "Notes", "Extra"],
      ["Nov 2", "412"],
      ["Nov 9", "655", "Ads"],
    ];
    expect(sheetCorner(rows, 2, 4)).toEqual([
      ["Week", "Signups", "Source", "Notes"],
      ["Nov 2", "412", "", ""],
    ]);
    expect(sheetCorner([])).toEqual([]);
  });
});

describe("front matter in a page's glance", () => {
  it("leaves out a task's or a project's fields", () => {
    const text = "---\nname: Spring launch\nstatus: in_progress\nicon: 🌲\n---\n\n# Spring launch\n\nThe app's public launch.\n";
    expect(pageLines(text)).toEqual([
      { kind: "heading", text: "Spring launch" },
      { kind: "text", text: "The app's public launch." },
    ]);
  });

  it("keeps text with no front matter, or one that never closes", () => {
    expect(withoutFrontMatter("# Title\n---\nmore")).toBe("# Title\n---\nmore");
    expect(withoutFrontMatter("---\nname: x\nno end")).toBe("---\nname: x\nno end");
    expect(withoutFrontMatter("---\nid: SALE-1\n---")).toBe("");
  });
});

describe("pageLines on tables and HTML", () => {
  it("reads a table's rows as their cells, skips its delimiter row, and turns <br> into spaces", () => {
    const text = "| Goal | Owner |\n| --- | :-: |\n| <br/>Callout<br>- bullet one | Sam |\n\n> [!NOTE]\n> Useful <b>bold</b> note.\n";
    expect(pageLines(text)).toEqual([
      { kind: "text", text: "Goal · Owner" },
      { kind: "text", text: "Callout - bullet one · Sam" },
      { kind: "text", text: "Useful bold note." },
    ]);
  });
});

describe("pageLines on wrapped paragraphs", () => {
  it("joins a paragraph's soft-wrapped lines, and keeps list items, headings and new paragraphs apart", () => {
    const text = "Fernway's public launch. On launch day we\nannounce it.\n\n## Goal\n\n25,000 signups\nwithin 30 days.\n- one\n- two\nafter the list\n";
    expect(pageLines(text)).toEqual([
      { kind: "text", text: "Fernway's public launch. On launch day we announce it." },
      { kind: "heading", text: "Goal" },
      { kind: "text", text: "25,000 signups within 30 days." },
      { kind: "text", text: "one" },
      { kind: "text", text: "two" },
      { kind: "text", text: "after the list" },
    ]);
  });
});
