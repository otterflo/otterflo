import { describe, expect, it } from "vitest";
import type { Marked } from "../line-diff";
import { aroundChange, editsBetween, isRewritten, wordDiff, wordsOf } from "../word-diff";
import { dice } from "./random-edits";

/* Which words differ between two versions of one line, in pieces a person can read. */

/** The line as one text: [-taken out-] and {+put in+}. */
const shown = (parts: readonly Marked[]) => parts.map(({ text, mark }) => (mark === "removed" ? `[-${text}-]` : mark === "added" ? `{+${text}+}` : text)).join("");
const words = (before: string, after: string) => shown(wordDiff(before, after));

describe("words that are compared by more than their letters", () => {
  /** The words of a line, each with how it is set: "bold" for those named. */
  const set = (line: string, bold: readonly string[] = []) => wordsOf(line).map((word) => ({ ...word, key: `${word.text}|${bold.includes(word.text) ? "bold" : ""}` }));
  const said = (was: ReturnType<typeof set>, now: ReturnType<typeof set>) =>
    editsBetween(was, now).map((edit) => [was.slice(edit.from, edit.to).map(({ text }) => text), now.slice(edit.start, edit.end).map(({ text }) => text)]);

  it("sees a word that only became bold", () => {
    expect(said(set("Ship it on Friday"), set("Ship it on Friday"))).toEqual([]);
    expect(said(set("Ship it on Friday"), set("Ship it on Friday", ["Friday"]))).toEqual([[["Friday"], ["Friday"]]]);
  });

  it("tells a line written anew by one piece over all of both", () => {
    const was = set("The store opens at nine");
    const now = set("Riley wrote the new price list");
    expect(editsBetween(was, now)).toEqual([{ from: 0, to: was.length, start: 0, end: now.length }]);
  });
});

describe("words that differ", () => {
  it("marks the word that was replaced, and keeps the spaces outside", () => {
    expect(wordDiff("Start with the bug", "Start with the customer")).toEqual([
      { text: "Start with the " },
      { text: "bug", mark: "removed" },
      { text: "customer", mark: "added" },
    ]);
  });

  it("leaves the punctuation around a word alone", () => {
    expect(words("We ship on Friday.", "We ship on Monday.")).toBe("We ship on [-Friday-]{+Monday+}.");
    expect(words("Ask Sam (on call), then write it down", "Ask Riley (on call), then write it down")).toBe("Ask [-Sam-]{+Riley+} (on call), then write it down");
    expect(words("It costs $1,200.", "It costs $1,350.")).toBe("It costs [-$1,200-]{+$1,350+}.");
    expect(words("const total = price * quantity;", "const total = price * quantity * (1 - discount);")).toBe("const total = price * quantity{+ * (1 - discount)+};");
    expect(words("See https://acme.example/pricing for more", "See https://acme.example/plans for more")).toBe("See [-https://acme.example/pricing-]{+https://acme.example/plans+} for more");
  });

  it("marks only what came, and only what went", () => {
    expect(words("We ship on Friday", "We ship the app on Friday")).toBe("We ship {+the app +}on Friday");
    expect(words("We ship the app on Friday", "We ship on Friday")).toBe("We ship [-the app -]on Friday");
    expect(words("Done", "Done, for now")).toBe("Done{+, for now+}");
    expect(words("for now, done", "done")).toBe("[-for now, -]done");
  });

  it("marks two places in one line", () => {
    expect(words("Alex writes the first draft and Sam reads the whole text on Tuesday", "Riley writes the first draft and Sam reads the whole text on Thursday")).toBe(
      "[-Alex-]{+Riley+} writes the first draft and Sam reads the whole text on [-Tuesday-]{+Thursday+}",
    );
  });

  it("takes a small word between two replaced ones with them, so nobody reads five chips in a row", () => {
    expect(words("We meet on Monday at noon", "We meet on Tuesday at nine")).toBe("We meet on [-Monday at noon-]{+Tuesday at nine+}");
    expect(words("Our prices: small, large", "Our prices: tiny, huge")).toBe("Our prices: [-small, large-]{+tiny, huge+}");
  });

  it("keeps a small word where nothing was replaced on one side of it", () => {
    expect(words("Take a bag", "Take only a big bag")).toBe("Take {+only +}a {+big +}bag");
  });

  it("shows a line that hardly has a word in common with the old one as replaced", () => {
    const parts = wordDiff("The store opens at nine", "Riley wrote the new price list");
    expect(parts).toEqual([
      { text: "The store opens at nine", mark: "removed" },
      { text: "Riley wrote the new price list", mark: "added" },
    ]);
    expect(isRewritten(parts)).toBe(true);
    expect(isRewritten(wordDiff("Start with the bug", "Start with the customer"))).toBe(false);
    expect(isRewritten(wordDiff("the same", "the same"))).toBe(false);
  });

  it("doesn't count spaces and line ends", () => {
    expect(wordDiff("two  words\nhere", " two words here ")).toEqual([{ text: "two words here" }]);
    expect(wordDiff("", "")).toEqual([]);
    expect(wordDiff("", "new")).toEqual([{ text: "new", mark: "added" }]);
    expect(wordDiff("old", " ")).toEqual([{ text: "old", mark: "removed" }]);
  });

  it("finds words in writing without spaces", () => {
    expect(words("明日は東京で会議があります。", "明日は大阪で会議があります。")).toBe("明日は[-東京-]{+大阪+}で会議があります。");
    expect(words("我们星期五发布新版本", "我们星期一发布新版本")).toMatch(/^我们.*\{\+.*一.*\+\}.*发布新版本$/);
  });

  it("never cuts a letter or an emoji in half", () => {
    expect(words("Party 👩‍👩‍👧 on Friday", "Party 👨‍👩‍👦 on Friday")).toBe("Party [-👩‍👩‍👧-]{+👨‍👩‍👦+} on Friday");
    expect(words("Café opens", "Cafe opens")).toBe("[-Café-]{+Cafe+} opens");
  });

  it("gives both lines back, whatever was edited", () => {
    const roll = dice(7);
    const bare = (parts: readonly Marked[], mark: string) =>
      parts
        .filter((part) => part.mark !== mark)
        .map((part) => part.text)
        .join("")
        .replace(/\s+/g, "");
    for (let run = 0; run < 3000; run++) {
      const line = Array.from({ length: roll.number(14) }, () => roll.pick(["the", "a", "store", "opens,", "“nine”", "at", "Friday.", "(noon)", "$5", "—", "it's"]));
      const next = [...line];
      for (let edits = roll.number(5); edits > 0; edits--) {
        const at = roll.number(next.length + 1);
        if (roll.chance(0.5)) next.splice(at, roll.number(2), roll.pick(["new", "the", "price,", "ten.", "…"]));
        else next.splice(at, 1);
      }
      const before = line.join(" ");
      const after = next.join(roll.chance(0.1) ? "  " : " ");
      const parts = wordDiff(before, after);
      expect(bare(parts, "added"), `${before} | ${after}`).toBe(before.replace(/\s+/g, ""));
      expect(bare(parts, "removed"), `${before} | ${after}`).toBe(after.replace(/\s+/g, ""));
      // Something to see in every part, and never two of a kind side by side.
      for (const [index, part] of parts.entries()) {
        expect(part.text.trim()).not.toBe("");
        expect(part.mark ?? "none").not.toBe(parts[index - 1]?.mark ?? (index > 0 ? "none" : "first"));
      }
    }
  });
});

describe("a long line", () => {
  const filler = (count: number) => Array.from({ length: count }, (_, index) => `word${index}`).join(" ");

  it("shows the change with a few words on each side", () => {
    const { parts, more } = aroundChange(wordDiff(`${filler(200)} Friday ${filler(200)}`, `${filler(200)} Monday ${filler(200)}`));
    expect(more).toBe(0);
    expect(parts.map((part) => part.mark)).toEqual([undefined, "removed", "added", undefined]);
    expect(parts[0]!.text).toMatch(/^… word\d+ .* word199 $/);
    expect(parts[3]!.text).toMatch(/^ word0 .* word\d+ …$/);
    expect(parts.map((part) => part.text).join("").length).toBeLessThan(200);
  });

  it("stays as it is when there is room", () => {
    const parts = wordDiff("Start with the bug", "Start with the customer");
    expect(aroundChange(parts)).toEqual({ parts, more: 0 });
  });

  it("cuts out the words between two changes", () => {
    const { parts } = aroundChange(wordDiff(`Alex ${filler(60)} Tuesday`, `Riley ${filler(60)} Thursday`));
    expect(shown(parts)).toMatch(/^\[-Alex-]\{\+Riley\+} word0 .* … .* word59 \[-Tuesday-]\{\+Thursday\+}$/);
  });

  it("counts the changes it has no room for", () => {
    const before = Array.from({ length: 12 }, (_, index) => `old${index} ${filler(20)}`).join(" ");
    const after = Array.from({ length: 12 }, (_, index) => `new${index} ${filler(20)}`).join(" ");
    const { parts, more } = aroundChange(wordDiff(before, after));
    const places = parts.filter((part) => part.mark === "added").length;
    expect(places).toBeGreaterThan(0);
    expect(places + more).toBe(12);
    expect(parts.map((part) => part.text).join("").length).toBeLessThan(400);
  });

  it("cuts a long new passage at a word, and says so", () => {
    const { parts } = aroundChange(wordDiff("Our plan.", `Our plan. ${filler(100)}`));
    expect(shown(parts)).toMatch(/^Our plan\.\{\+ word0 .* word\d+ …\+}$/);
    expect(parts.map((part) => part.text).join("").length).toBeLessThan(260);
  });

  it("cuts writing without spaces between two letters", () => {
    const { parts } = aroundChange(wordDiff(`${"東京".repeat(200)}。古い`, `${"東京".repeat(200)}。新しい`));
    expect(parts[0]!.text.startsWith("…")).toBe(true);
    expect(parts.map((part) => part.text).join("").length).toBeLessThan(200);
    const family = aroundChange(wordDiff(`${"👩‍👩‍👧".repeat(90)} no`, `${"👩‍👩‍👧".repeat(90)} yes`));
    expect(family.parts[0]!.text.replace(/[…\s]/g, "")).toMatch(/^(👩‍👩‍👧)+$/u);
    const made = aroundChange(wordDiff("Yes", `Yes ${"👩‍👩‍👧".repeat(90)}`));
    expect(made.parts[1]!.text.replace(/[…\s]/g, "")).toMatch(/^(👩‍👩‍👧)+$/u);
  });

  it("shows some of the new words beside a long passage that went", () => {
    const { parts } = aroundChange(wordDiff(filler(60), filler(60).replaceAll("word", "step")));
    expect(parts.map((part) => part.mark)).toEqual(["removed", "added"]);
    for (const part of parts) expect(part.text.length).toBeLessThan(130);
  });

  it("is quick with a page on one line, and with marks nobody puts in a sentence", () => {
    const start = performance.now();
    wordDiff(filler(150_000), filler(150_001).replace("word75000 ", "other "));
    wordDiff(`a${".".repeat(500_000)}b`, `a${".".repeat(500_000)}c`);
    expect(performance.now() - start).toBeLessThan(3000);
  });
});
