import { describe, expect, it } from "vitest";
import { createPageKit } from "@/features/files/editor/page/extensions";
import { contentOf, fileTextOf, PageText } from "../page-text";

const text = new PageText(createPageKit());

const ODD = [
  "---",
  "title: Launch brief",
  "---",
  "",
  "Intro with __bold__, *emphasis* and snake_case & ampersands.",
  "",
  "",
  "*   loose item",
  "*   another item",
  "",
  "| Name | Due |",
  "|:-----|----:|",
  "| Press kit | Dec 15 |",
  "",
  "Tail.",
  "",
].join("\r\n");

describe("the writer's text", () => {
  it("is the room's version byte for byte when nothing changed", () => {
    const doc = text.docOf(contentOf(ODD, "whole"));
    expect(text.fileText(doc, ODD, "whole")).toBe(ODD);
  });

  it("keeps every untouched block's bytes and the file's line endings when one block changes", () => {
    const edited = contentOf(ODD, "whole").replace("Tail.", "Tail, edited.");
    const saved = text.fileText(text.docOf(edited), ODD, "whole");
    expect(saved).toBe(ODD.replace("Tail.", "Tail, edited."));
    expect(saved).toContain("Intro with __bold__, *emphasis* and snake_case & ampersands.\r\n\r\n\r\n*   loose item");
    expect(saved).toContain("|:-----|----:|");
  });

  it("puts a task's description back under the front matter of the room's version", () => {
    const task = "---\nid: MKT-12\nstatus: doing\n---\n\nDraft the launch emails.\n";
    expect(contentOf(task, "description")).toBe("Draft the launch emails.");
    const doc = text.docOf("Draft the launch emails, all three.");
    expect(text.fileText(doc, task, "description")).toBe("---\nid: MKT-12\nstatus: doing\n---\n\nDraft the launch emails, all three.\n");
    expect(text.fileText(text.docOf("Draft the launch emails."), task, "description")).toBe(task);
    expect(fileTextOf(task, "Draft the launch emails.", "description")).toBe(task);
  });
});
