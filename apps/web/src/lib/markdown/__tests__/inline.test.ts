import { describe, expect, it } from "vitest";
import { inlineMarkdown, inlinePlainText, type InlinePart } from "../inline";

/*
 * The inline Markdown of a run's summary (../inline.ts): what becomes a link, bold, italic, struck
 * or code, and what stays exactly as written.
 */

const text = (value: string): InlinePart => ({ kind: "text", text: value });
const link = (href: string, ...children: InlinePart[]): InlinePart => ({ kind: "link", href, children });
const FILE = "http://app.otterflo.localhost:4300/w/acme/files/launch-announcement-0b1c4f6e7a2d4c8e9f0a1b2c3d4e5f60";

describe("inline Markdown in a run's summary", () => {
  it("reads the link a summary used to show as raw markup", () => {
    expect(inlineMarkdown(`I wrote [Launch announcement.md](${FILE}) and left the rest.`)).toEqual([
      text("I wrote "),
      link(FILE, text("Launch announcement.md")),
      text(" and left the rest."),
    ]);
    // Several links, a title, angle brackets around an address with spaces, parentheses inside one.
    expect(inlineMarkdown('[a](https://acme.example/a "The a page"), [plan](</Marketing/Launch plan.md>) and [wiki](https://acme.example/w/Q4_(2026))')).toEqual([
      link("https://acme.example/a", text("a")),
      text(", "),
      link("/Marketing/Launch plan.md", text("plan")),
      text(" and "),
      link("https://acme.example/w/Q4_(2026)", text("wiki")),
    ]);
    // An image is a link to it, never a picture that loads.
    expect(inlineMarkdown("See ![the chart](https://acme.example/chart.png).")).toEqual([
      text("See "),
      link("https://acme.example/chart.png", text("the chart")),
      text("."),
    ]);
  });

  it("finds bare and angle-bracketed web addresses, without the sentence's punctuation", () => {
    expect(inlineMarkdown("Deployed to https://acme.example/launch. Docs: <https://acme.example/docs>")).toEqual([
      text("Deployed to "),
      link("https://acme.example/launch", text("https://acme.example/launch")),
      text(". Docs: "),
      link("https://acme.example/docs", text("https://acme.example/docs")),
    ]);
    expect(inlineMarkdown("(see https://acme.example/a_(b))")).toEqual([text("(see "), link("https://acme.example/a_(b)", text("https://acme.example/a_(b)")), text(")")]);
    // Not an address: inside a word, or a scheme with no host.
    expect(inlineMarkdown("xhttps://acme.example and https:// alone")).toEqual([text("xhttps://acme.example and https:// alone")]);
  });

  it("draws bold, italic, struck and code, also inside one another and inside links", () => {
    expect(inlineMarkdown("**Done.** Fixed *two* typos, ~~three~~, in `README.md`.")).toEqual([
      { kind: "strong", children: [text("Done.")] },
      text(" Fixed "),
      { kind: "em", children: [text("two")] },
      text(" typos, "),
      { kind: "del", children: [text("three")] },
      text(", in "),
      { kind: "code", text: "README.md" },
      text("."),
    ]);
    expect(inlineMarkdown("__Kept__ _all_ of ***it***")).toEqual([
      { kind: "strong", children: [text("Kept")] },
      text(" "),
      { kind: "em", children: [text("all")] },
      text(" of "),
      { kind: "strong", children: [{ kind: "em", children: [text("it")] }] },
    ]);
    expect(inlineMarkdown("**See [the plan](https://acme.example/plan)** and [*the notes*](https://acme.example/notes)")).toEqual([
      { kind: "strong", children: [text("See "), link("https://acme.example/plan", text("the plan"))] },
      text(" and "),
      link("https://acme.example/notes", { kind: "em", children: [text("the notes")] }),
    ]);
  });

  it("keeps everything else as written: line breaks, list marks, paths, lone markers and broken links", () => {
    const summary = "Done:\n- Drafted the email\n* Checked links\n# Not a heading\n1. Numbered";
    expect(inlineMarkdown(summary)).toEqual([text(summary)]);
    for (const written of [
      "Not saved: /Marketing/q4_plan_v2.md (too large)",
      "Wrote /Marketing/_drafts/a.md and /Sales/_old/b.md",
      "2 * 3 * 4 = 24, and a star at the end*",
      "**not closed, and *nor this",
      "[a label] (no address), [another](",
      "`unclosed code and <b>tags</b> stay words",
      "snake_case_name, 5_000_000 and a_b_c",
      "card__title to card__text, and my__file__name",
    ]) {
      expect(inlineMarkdown(written)).toEqual([text(written)]);
    }
    // As in CommonMark and on GitHub, `__init__` between spaces is bold: agents write code in backticks.
    expect(inlineMarkdown("the __init__ method")).toEqual([text("the "), { kind: "strong", children: [text("init")] }, text(" method")]);
    // A backslash keeps a marker as words.
    expect(inlineMarkdown("\\*not italic\\* and \\[not a link\\](x)")).toEqual([text("*not italic* and [not a link](x)")]);
    // Code keeps what is inside it as written.
    expect(inlineMarkdown("Run `pnpm **build**` and ``a ` b``")).toEqual([
      text("Run "),
      { kind: "code", text: "pnpm **build**" },
      text(" and "),
      { kind: "code", text: "a ` b" },
    ]);
  });

  it("never reads emphasis or a link across lines", () => {
    expect(inlineMarkdown("*one\ntwo*")).toEqual([text("*one\ntwo*")]);
    // The address on the second line is still an address.
    expect(inlineMarkdown("[one\ntwo](https://acme.example)")).toEqual([
      text("[one\ntwo]("),
      link("https://acme.example", text("https://acme.example")),
      text(")"),
    ]);
    expect(inlineMarkdown("**a**\n**b**")).toEqual([{ kind: "strong", children: [text("a")] }, text("\n"), { kind: "strong", children: [text("b")] }]);
  });

  it("leaves a very long line, and emphasis nested very deep, as words", () => {
    const long = `**${"a".repeat(5000)}**`;
    expect(inlineMarkdown(long)).toEqual([text(long)]);
    const deep = `${"*_".repeat(10)}x${"_*".repeat(10)}`;
    expect(inlinePlainText(deep)).toContain("x");
  });

  it("gives the words alone for a system notification", () => {
    expect(inlinePlainText(`The **plan** is in [Launch plan.md](${FILE}); see \`notes.md\`.\nNot saved: a.md (too large)`)).toBe(
      "The plan is in Launch plan.md; see notes.md.\nNot saved: a.md (too large)",
    );
    expect(inlinePlainText("")).toBe("");
  });
});
