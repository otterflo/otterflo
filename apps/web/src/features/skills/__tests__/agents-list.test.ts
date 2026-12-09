import { describe, expect, it } from "vitest";
import { budgetLine, frontMatterLines, inList, listLine, skillMarkdown, tokensOf } from "../agents-list";

/*
 * The list agents get at start (contracts/skills.md, "The list"), and a SKILL.md as people wrote
 * it with the keys agents don't get marked ("SKILL.md").
 */

describe("the list", () => {
  it("is one line a skill: name, where, and the line cut to 200 characters", () => {
    const base = { name: "launch-email", scope: "team" as const, team: { id: "f", name: "Fernway" }, project: null };
    expect(listLine({ ...base, description: "Use this when writing a launch email for Fernway." }, "Acme Studio")).toBe("- launch-email · Fernway · Use this when writing a launch email for Fernway.");
    const long = listLine({ ...base, description: "x".repeat(300) }, "Acme Studio");
    expect(long.endsWith("…")).toBe(true);
    expect(long.length).toBe("- launch-email · Fernway · ".length + 200);
  });

  it("holds only skills that are on and listed", () => {
    expect(inList({ state: "on", listed: true, description: "Use this when…" })).toBe(true);
    expect(inList({ state: "off", listed: true, description: "Use this when…" })).toBe(false);
    expect(inList({ state: "held", listed: true, description: "Use this when…" })).toBe(false);
    expect(inList({ state: "on", listed: false, description: "Use this when…" })).toBe(false);
    expect(inList({ state: "on", listed: true, description: null })).toBe(false);
  });

  it("counts tokens as characters ÷ 4", () => {
    expect(tokensOf("abcd")).toBe(1);
    expect(tokensOf("abcde")).toBe(2);
    expect(budgetLine(9, 610)).toBe("9 skills listed · about 610 of 1,000 tokens");
    expect(budgetLine(1, 40)).toBe("1 skill listed · about 40 of 1,000 tokens");
  });
});

describe("SKILL.md", () => {
  it("marks the keys agents don't get", () => {
    const lines = frontMatterLines({ name: "launch-email", description: "Use this when writing one.", "allowed-tools": "Bash", model: "opus" });
    expect(lines.map((line) => [line.key, line.dropped])).toEqual([
      ["name", false],
      ["description", false],
      ["allowed-tools", true],
      ["model", true],
    ]);
  });

  it("is the front matter, then the instructions", () => {
    expect(skillMarkdown({ frontMatter: { name: "launch-email", description: "Use this when: writing one" }, instructions: "\n# Launch email\n", droppedKeys: [] })).toBe(
      '---\nname: launch-email\ndescription: "Use this when: writing one"\n---\n\n# Launch email\n',
    );
    expect(skillMarkdown({ frontMatter: {}, instructions: "Just steps.", droppedKeys: [] })).toBe("Just steps.");
  });
});
