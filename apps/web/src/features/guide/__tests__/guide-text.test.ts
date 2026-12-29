import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { markdownComponents, markdownElement } from "@/lib/markdown/renderer";
import { guideParts, type TextMark } from "../guide-text";
import { typedLines } from "../typed-lines";

/** A text as the Guide shows it, with the lines `changed` marked (counted from 1 in what was typed). */
function shown(typed: string, changed: number[] = [], { isFile = false } = {}): string {
  const lines = isFile ? null : typedLines(typed);
  const mark: TextMark = { hunks: changed.map((line) => ({ start: line, lines: 1, added: 1, removed: 0 })), label: "Changed by Otterflo at 9:26 AM" };
  return renderToStaticMarkup(markdownElement(lines?.text ?? typed, guideParts(lines ? typed : null, lines?.lineOf ?? null, mark)(markdownComponents({ policy: { origins: [] }, base: "http://localhost" }))));
}

/** The words of every part that has the bar. */
const marked = (html: string) => [...html.matchAll(/<(p|li|h\d)[^>]*><span[^>]*data-slot="changed-bar"[^>]*><\/span>(.*?)<\/\1>/gs)].map((match) => match[2]!.replace(/<[^>]+>/g, "").trim());

describe("the bar beside what changed last", () => {
  const typed = "We write short sentences.\nWe call customers by their first name.\nWe ask first.";

  it("stands beside the line that changed, also when the lines were typed without an empty one between them", () => {
    expect(marked(shown(typed, [2]))).toEqual(["We call customers by their first name."]);
    expect(shown(typed, [2])).toContain("Changed by Otterflo at 9:26 AM");
  });

  it("stands beside a list's item, and not beside the list around it", () => {
    expect(marked(shown("- One\n- Two\n- Three", [3]))).toEqual(["Three"]);
  });

  it("stands nowhere when nobody else changed anything", () => {
    expect(shown(typed)).not.toContain("changed-bar");
  });

  it("goes by a file's own lines", () => {
    expect(marked(shown("# Voice\n\nPlain words.\n\nNo jargon.", [5], { isFile: true }))).toEqual(["No jargon."]);
  });
});

describe("room between the lines", () => {
  it("is kept where an empty line was typed", () => {
    const html = shown("One.\nTwo.\n\nThree.");
    const spaced = [...html.matchAll(/<p[^>]*class="([^"]*)"[^>]*>(.*?)<\/p>/gs)].map((match) => [match[2], match[1]!.split(" ").includes("mt-2")]);
    expect(spaced).toEqual([
      ["One.", false],
      ["Two.", false],
      ["Three.", true],
    ]);
  });
});
