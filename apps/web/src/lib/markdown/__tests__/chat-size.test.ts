import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import MarkdownRenderer from "../renderer";
import type { MarkdownSize } from "../size";

/** What an agent wrote in a chat (`size="chat"`): nothing of it goes missing, and nothing of it is drawn as HTML. */

const render = (text: string, size: MarkdownSize = "chat") => renderToStaticMarkup(createElement(MarkdownRenderer, { text, size }));
/** The words a person reads. */
const words = (html: string) =>
  html
    .replace(/<br\/?>/g, "\n")
    .replace(/<[^>]+>/g, "")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .trim();

describe("HTML in an answer", () => {
  it.each([
    ["The <Header> renders twice.", "The <Header> renders twice."],
    ["Put <your-name> there, then `curl`.", "Put <your-name> there, then curl."],
    ["It is a Map<string, number>, not an Array<string>.", "It is a Map<string, number>, not an Array<string>."],
    ["<Header>\n  <Logo />\n</Header>", "<Header>\n<Logo />\n</Header>"],
    ["Open <header> and </footer>.", "Open <header> and </footer>."],
  ])("keeps a tag that is something it says: %s", (text, expected) => {
    expect(words(render(text)).replace(/\n\s+/g, "\n")).toBe(expected);
  });

  it("drops tags that only change how words look, and comments, and keeps the words", () => {
    expect(words(render("Press <kbd>⌘</kbd> <b>now</b><!-- not for you -->."))).toBe("Press ⌘ now.");
    expect(words(render("<details>\n<summary>More</summary>\n\nThe rest.\n\n</details>"))).toMatch(/^More\s*The rest\.$/);
    expect(render("<!-- nothing to read -->")).not.toContain("<p");
  });

  it("breaks a line where it says so, in a table's cell too", () => {
    expect(words(render("| Day |\n|---|\n| Monday<br>Tuesday |"))).toMatch(/Monday\s*\nTuesday$/);
  });

  it("never draws any of it", () => {
    const html = render('<script>alert(1)</script> <b>Bold?</b> <img src=x onerror=alert(1)>\n\nAnd <iframe src="https://evil.example"></iframe> <style>p { display: none }</style>');
    expect(html).not.toMatch(/<(script|img|iframe|style|b)\b/i);
    expect(words(html)).toContain("<script>alert(1)</script> Bold?");
  });

  it("leaves other places as they are", () => {
    expect(words(render("The <Header> renders twice.", "compact"))).toBe("The  renders twice.");
  });
});

describe("a list in an answer", () => {
  it("has each item in its own writing direction, its bullet with it", () => {
    const html = render("- העמוד מוכן\n- The countdown runs\n- [ ] Press list");
    expect(html.match(/<li dir="auto"/g)).toHaveLength(3);
    expect(html).not.toMatch(/<ul[^>]* dir=/);
  });
});

describe("what is wider than a chat", () => {
  it("scrolls inside itself: a table of twelve columns, and code", () => {
    const row = (cell: (n: number) => string) => `| ${Array.from({ length: 12 }, (_, n) => cell(n)).join(" | ")} |`;
    const table = [row((n) => `Month ${n + 1}`), row(() => "---"), row((n) => `$${n * 1000}`)].join("\n");
    const html = render(`${table}\n\n\`\`\`ts\nconst long = "${"launch ".repeat(40)}";\n\`\`\``);
    expect(html.match(/<th\b/g)).toHaveLength(12);
    expect(html).toMatch(/<div class="[^"]*overflow-x-auto[^"]*"><table/);
    expect(html).toMatch(/<pre class="[^"]*overflow-x-auto/);
  });
});
