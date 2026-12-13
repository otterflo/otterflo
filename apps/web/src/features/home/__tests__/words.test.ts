import { describe, expect, it } from "vitest";
import { countWord, documentTitle, greeting, greetingLine, greetingParts, itemTitle, kindLabel, listWords } from "../words";

describe("Home's greeting", () => {
  it("says the part of the day and the first name", () => {
    expect(greeting(new Date(2026, 11, 8, 8, 0), "Alex Morgan")).toBe("Good morning, Alex");
    expect(greeting(new Date(2026, 11, 8, 13, 0), "Alex Morgan")).toBe("Good afternoon, Alex");
    expect(greeting(new Date(2026, 11, 8, 21, 0), "Alex Morgan")).toBe("Good evening, Alex");
    expect(greeting(new Date(2026, 11, 8, 2, 0), "Alex Morgan")).toBe("Good evening, Alex");
    expect(greeting(new Date(2026, 11, 8, 9, 0), "")).toBe("Good morning");
  });

  it("gives the name apart, for First Light's italic blue name", () => {
    expect(greetingParts(new Date(2026, 11, 8, 8, 0), "Alex Morgan")).toEqual({ lead: "Good morning", name: "Alex" });
    expect(greetingParts(new Date(2026, 11, 8, 19, 0), "")).toEqual({ lead: "Good evening", name: null });
  });

  it("counts what waits in words, and says what an agent finished", () => {
    expect(greetingLine({ waiting: 3, finished: { agent: "Otterflo", what: "the changes in Holiday drop" } })).toBe("Three things need you. Otterflo finished the changes in Holiday drop.");
    expect(greetingLine({ waiting: 1, finished: null })).toBe("One thing needs you.");
    expect(greetingLine({ waiting: 0, finished: null })).toBe("Nothing needs you right now.");
    expect(greetingLine({ waiting: 14, finished: null })).toBe("14 things need you.");
    expect(countWord(2)).toBe("Two");
  });
});

describe("a document's title", () => {
  it("is its first heading, without Markdown marks", () => {
    expect(documentTitle("hearth-brand.md", "# Hearth & Co. brand\n\nStoneware.")).toBe("Hearth & Co. brand");
    expect(documentTitle("notes.md", "Some text\n\n## The **plan** [here](x)\n")).toBe("The plan here");
  });

  it("skips code fences and reads front matter's title", () => {
    expect(documentTitle("a.md", "```\n# not a heading\n```\n# Real")).toBe("Real");
    expect(documentTitle("a.md", "---\ntitle: Launch plan\n---\n# Other")).toBe("Launch plan");
  });

  it("falls back to the name without .md, and keeps other names", () => {
    expect(documentTitle("Pricing questions.md", "no heading here")).toBe("Pricing questions");
    expect(documentTitle("Pricing questions.md", null)).toBe("Pricing questions");
    expect(documentTitle("report.pdf", null)).toBe("report.pdf");
  });
});

describe("a card's kind", () => {
  const file = (name: string, path = `/General/${name}`, mediaType: string | null = null) => ({ name, path, kind: "file" as const, mediaType });
  it("names what the item is", () => {
    expect(kindLabel(file("brief.md"))).toBe("Doc");
    expect(kindLabel(file("MKT-1 Draft.md", "/Marketing/Tasks/MKT-1 Draft.md"))).toBe("Task");
    expect(kindLabel(file("project.md", "/Marketing/Projects/Spring/project.md"))).toBe("Project");
    expect(kindLabel(file("leads.csv"))).toBe("Sheet");
    expect(kindLabel(file("cover.png", "/General/cover.png", "image/png"))).toBe("Image");
    expect(kindLabel(file("deck.pdf"))).toBe("PDF");
    expect(kindLabel({ name: "Landing page", path: "/General/Landing page", kind: "design", mediaType: null })).toBe("Design");
    expect(kindLabel(file("archive.zip"))).toBe("File");
  });

  it("lists names in a sentence", () => {
    expect(listWords(["HubSpot"])).toBe("HubSpot");
    expect(listWords(["HubSpot", "Gmail", "Google Analytics"])).toBe("HubSpot, Gmail and Google Analytics");
    expect(listWords(["A", "B", "C", "D", "E"])).toBe("A, B, C and 2 more");
  });
});

describe("what Home calls a file", () => {
  it("calls a project.md its project, by its front matter's name or its folder", () => {
    const file = { name: "project.md", path: "/Fernway/Projects/Spring launch/project.md" };
    expect(itemTitle(file, "---\nname: Spring launch\nstatus: in_progress\nicon: 🌲\n---\n\n**Goal:** a launch.\n\n## Goal\n")).toBe("Spring launch");
    expect(itemTitle(file, "## Goal\n")).toBe("Spring launch");
    expect(itemTitle(file)).toBe("Spring launch");
  });

  it("calls a design's design.json the design", () => {
    expect(itemTitle({ name: "design.json", path: "/Fernway/Projects/Spring launch/App screens/design.json" }, '{"version":1}')).toBe("App screens");
  });

  it("calls a folder's AGENTS.md its notes, as the Guide does", () => {
    expect(itemTitle({ name: "AGENTS.md", path: "/Sales/AGENTS.md" }, "# Sales\n\nShort emails.\n")).toBe("Sales notes");
    expect(itemTitle({ name: "AGENTS.md", path: "/Sales/AGENTS.md" })).toBe("Sales notes");
  });

  it("reads anything else as documentTitle does", () => {
    expect(itemTitle({ name: "Launch plan.md", path: "/Fernway/docs/Launch plan.md" })).toBe("Launch plan");
    expect(itemTitle({ name: "notes.md", path: "/Private/notes.md" }, "# Notes to self\n")).toBe("Notes to self");
  });
});
