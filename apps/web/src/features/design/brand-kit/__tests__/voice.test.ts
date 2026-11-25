import { describe, expect, it } from "vitest";
import { hasVoice, parseVoice, plainInline } from "../voice";

const BRAND_MD = `# Fernway voice

Agents read this file before they write for Fernway.

## Do

- Plain, warm words
- Dates as “March 17”
* **One idea** per post

## Don’t

- Exclamation marks
- Stock photos
- Gradients on text

## Say

- plan, your week
- team
- "calm"

## Avoid:

- synergy, leverage, game-changing

## Notes

- Not a voice list
`;

describe("brand voice", () => {
  it("lists the Do, Don't, Say and Avoid bullets", () => {
    expect(parseVoice(BRAND_MD)).toEqual({
      do: ["Plain, warm words", "Dates as “March 17”", "One idea per post"],
      dont: ["Exclamation marks", "Stock photos", "Gradients on text"],
      say: ["plan", "your week", "team", "calm"],
      avoid: ["synergy", "leverage", "game-changing"],
    });
  });

  it("takes any heading level and case, and Do not", () => {
    const voice = parseVoice("### DO\n1. Short lines\n#### do not\n- Jargon\n");
    expect(voice.do).toEqual(["Short lines"]);
    expect(voice.dont).toEqual(["Jargon"]);
  });

  it("skips code blocks and other sections", () => {
    const voice = parseVoice("## Do\n```\n- not a bullet\n```\n- Real one\n## Examples\n- Ignored\n");
    expect(voice.do).toEqual(["Real one"]);
    expect(hasVoice(voice)).toBe(true);
  });

  it("drops duplicates and empty bullets", () => {
    expect(parseVoice("## Say\n- team, Team\n- \n").say).toEqual(["team"]);
  });

  it("is empty without the headings", () => {
    const voice = parseVoice("# Fernway\n\nWe write plainly.\n- a list without a heading\n");
    expect(hasVoice(voice)).toBe(false);
  });

  it("reads inline Markdown as plain text", () => {
    expect(plainInline("**Bold** and *soft* and `code` and [a link](https://example.com)")).toBe("Bold and soft and code and a link");
  });
});
