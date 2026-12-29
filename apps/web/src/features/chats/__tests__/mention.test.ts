import { describe, expect, it } from "vitest";
import { findNames, insertName, mentionAt, namesIn, removeMention } from "../mention";

/*
 * "@" in the message box (../mention.ts): where a name is being typed, what a pick does to the words,
 * and which names a text holds.
 */

const at = (text: string, caret = text.length) => mentionAt(text, caret)?.query ?? null;

describe("the name being typed", () => {
  it("starts with an @ at the start or after a space, up to the caret", () => {
    expect(at("@")).toBe("");
    expect(at("@pla")).toBe("pla");
    expect(at("Read @pla")).toBe("pla");
    expect(at("Read\n@pla now", 9)).toBe("pla");
    expect(at("Read @plan now")).toBeNull();
  });

  it("isn't an email address, nor an @ in the middle of a word", () => {
    expect(at("sam@acme")).toBeNull();
    expect(at("write to sam@acme.example")).toBeNull();
    expect(at("a@")).toBeNull();
  });

  it("starts right after a word where none has spaces, after a mark, and with the wide @ of those keyboards", () => {
    expect(at("请@Ott")).toBe("Ott");
    expect(at("你好，@张")).toBe("张");
    expect(at("これを＠Ott")).toBe("Ott");
    expect(at("(@sam")).toBe("sam");
    expect(at("👋@sam")).toBe("sam");
    // The end of an address's name, or of a link to someone's page.
    expect(at("sam.taylor+work@")).toBeNull();
    expect(at("https://social.example/@sam")).toBeNull();
    expect(at("@@sam")).toBeNull();
  });

  it("stops looking after a long run without a space", () => {
    expect(at(`@${"a".repeat(80)}`)).toBe("a".repeat(80));
    expect(at(`@${"a".repeat(81)}`)).toBeNull();
    expect(at("x".repeat(30_000))).toBeNull();
  });
});

describe("whom it finds", () => {
  const people = ["Avery Cole", "Casey Reed", "Renée Walker", "田中健", "김민수", "OpenCode"].map((name) => ({ name }));
  const found = (typed: string) => findNames(typed, people).map(({ name }) => name);

  it("goes by how a word of the name begins, or several of them in their order", () => {
    expect(found("ca")).toEqual(["Casey Reed"]);
    expect(found("cole")).toEqual(["Avery Cole"]);
    for (const typed of ["cr", "caseyr", "casey.reed", "CaseyR"]) expect(found(typed), typed).toEqual(["Casey Reed"]);
    expect(found("rc")).toEqual([]);
    expect(found("code")).toEqual(["OpenCode"]);
  });

  it("goes by no letters inside a word", () => {
    for (const typed of ["role", "ro", "ee", "sey", "very"]) expect(found(typed), typed).toEqual([]);
  });

  it("puts those whose name begins with it first", () => {
    expect(found("c")).toEqual(["Casey Reed", "Avery Cole", "OpenCode"]);
    expect(found("re")).toEqual(["Renée Walker", "Casey Reed"]);
  });

  it("knows a name typed without its accents, and any part of one that has no spaces", () => {
    expect(found("renee")).toEqual(["Renée Walker"]);
    expect(found("健")).toEqual(["田中健"]);
    expect(found("민수")).toEqual(["김민수"]);
  });

  it("is nobody for signs alone, and is quick with a name of a hundred words", () => {
    for (const typed of ["", "-", "...", "🙂"]) expect(found(typed), typed).toEqual([]);
    const started = performance.now();
    expect(findNames(`${"a".repeat(79)}b`, [{ name: "a ".repeat(100) }])).toEqual([]);
    expect(performance.now() - started).toBeLessThan(200);
  });
});

describe("a pick", () => {
  const mention = { start: 5, end: 9, query: "pla" };

  it("of a file takes the @ and what was typed out of the words", () => {
    expect(removeMention("Read @pla now", mention)).toEqual({ text: "Read now", caret: 5 });
    expect(removeMention("Read @pla", mention)).toEqual({ text: "Read ", caret: 5 });
  });

  it("of a name writes it out, with one space after it", () => {
    expect(insertName("Read @pla now", mention, "Sam Taylor")).toEqual({ text: "Read @Sam Taylor now", caret: 17 });
    expect(insertName("Read @pla", mention, "Otterflo")).toEqual({ text: "Read @Otterflo ", caret: 15 });
  });
});

describe("the names in a text", () => {
  const names = [{ name: "Sam" }, { name: "Sam Taylor" }, { name: "Otterflo" }, { name: "Claude Code" }];
  const found = (text: string) => namesIn(text, names).map(({ item, start, end }) => [item.name, text.slice(start, end)]);

  it("are found at the start, after a space or an opening mark, in any case, the longest first", () => {
    expect(found("@otterflo look at this with @Sam Taylor")).toEqual([["Otterflo", "@otterflo"], ["Sam Taylor", "@Sam Taylor"]]);
    expect(found("(@Sam) and “@Claude Code”, please")).toEqual([["Sam", "@Sam"], ["Claude Code", "@Claude Code"]]);
    expect(found("Thanks!\n@Sam, can you?")).toEqual([["Sam", "@Sam"]]);
    expect(found("@Sam's draft")).toEqual([["Sam", "@Sam"]]);
  });

  it("aren't part of a longer word, or of an address", () => {
    expect(found("@Samantha and @Otterflow")).toEqual([]);
    expect(found("sam@otterflo is no name, nor x@Sam")).toEqual([]);
    expect(found("@ Sam, @")).toEqual([]);
    expect(found("Otterflo, look at this")).toEqual([]);
  });

  it("are found between words that have no spaces, and before an ending that hangs on them", () => {
    expect(found("请@Otterflo看一下")).toEqual([["Otterflo", "@Otterflo"]]);
    expect(found("你好，@Claude Code，可以吗？")).toEqual([["Claude Code", "@Claude Code"]]);
    expect(found("これは＠Otterflo、お願い")).toEqual([["Otterflo", "＠Otterflo"]]);
    expect(found("@Otterflo에게 물어봐")).toEqual([["Otterflo", "@Otterflo"]]);
    expect(namesIn("@田中さん、@田中太郎さん", [{ name: "田中" }, { name: "田中太郎" }]).map(({ item }) => item.name)).toEqual(["田中", "田中太郎"]);
  });

  it("aren't a package or a page that is called so", () => {
    expect(found("npm install @otterflo/ui")).toEqual([]);
    expect(found('import { open } from "@otterflo-tools/sdk"')).toEqual([]);
    expect(found("see https://social.example/@sam")).toEqual([]);
    expect(found("`@Sam` is what it says")).toEqual([]);
    // A dash or a slash that ends the name is no package.
    expect(found("@Sam - and @Otterflo/ too")).toEqual([["Sam", "@Sam"], ["Otterflo", "@Otterflo"]]);
  });

  it("don't count in a block of code that is closed", () => {
    expect(found("Look:\n```ts\n@Sam()\nclass Draft {}\n```\nand @Otterflo, fix it")).toEqual([["Otterflo", "@Otterflo"]]);
    expect(found("~~~\n@Sam\n~~~  \n")).toEqual([]);
    // Shorter marks inside it don't close it, and three on one line are no block.
    expect(found("````\n```\n@Sam\n```\n````")).toEqual([]);
    expect(found("```one line```\n@Sam\n```one more```")).toEqual([["Sam", "@Sam"]]);
    // One that was never closed: who is named after it should still hear of it.
    expect(found("```\nconst draft = 1\n@Sam, look at this")).toEqual([["Sam", "@Sam"]]);
    expect(found("```\na\n```\n@Sam\n```\nb\n```")).toEqual([["Sam", "@Sam"]]);
  });

  it("are looked for quickly in a long text", () => {
    const long = `${"a@b ".repeat(20_000)}@Sam`;
    const started = performance.now();
    expect(found(long)).toEqual([["Sam", "@Sam"]]);
    expect(performance.now() - started).toBeLessThan(500);
  });

  it("with no name to look for, none", () => {
    expect(namesIn("@Sam", [])).toEqual([]);
    expect(namesIn("@ hello", [{ name: " " }])).toEqual([]);
  });
});
