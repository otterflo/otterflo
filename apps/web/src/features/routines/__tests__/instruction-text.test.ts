import { describe, expect, it } from "vitest";
import { firstWords, mergedText, placeInText, textBlocks } from "../instruction-text";

const seen = (text: string) => textBlocks(text).map(({ text: words, from, to, joined }) => [words, from, to, joined]);

describe("the blocks of the instructions", () => {
  it("are its lines, whether or not blank lines stand between them", () => {
    const apart = [
      ["Read every bug.", 1, 1, false],
      ["Count the customers.", 3, 3, false],
    ];
    expect(seen("Read every bug.\n\nCount the customers.")).toEqual(apart);
    expect(seen("Read every bug.\nCount the customers.\n")).toEqual([apart[0], ["Count the customers.", 2, 2, false]]);
    expect(seen("")).toEqual([]);
    expect(seen("\n\n  \n")).toEqual([]);
  });

  it("go together where the text has paragraphs too", () => {
    expect(seen("Look in:\n- Deals\n- Tasks\n\nThen write.").map(([words, , , joined]) => [words, joined])).toEqual([
      ["Look in:", false],
      ["- Deals", true],
      ["- Tasks", true],
      ["Then write.", false],
    ]);
  });

  it("keep code and tables in one piece, blank lines and all", () => {
    expect(seen("Run:\n```sh\nmake\n\nmake test\n```\nThen stop.")).toEqual([
      ["Run:", 1, 1, false],
      ["```sh\nmake\n\nmake test\n```", 2, 6, false],
      ["Then stop.", 7, 7, false],
    ]);
    expect(seen("```\nnever closed")).toEqual([["```\nnever closed", 1, 2, false]]);
    expect(seen("| A | B |\n| - | - |\n| 1 | 2 |\nAfter").map(([, from, to]) => [from, to])).toEqual([
      [1, 3],
      [4, 4],
    ]);
  });

  it("say how far in a line stands, since four spaces would make it code", () => {
    expect(textBlocks("- Deals\n    - Only the open ones").map(({ text, indent }) => [text, indent])).toEqual([
      ["- Deals", 0],
      ["- Only the open ones", 4],
    ]);
  });
});

describe("a click in what is drawn", () => {
  const place = (text: string, drawn: string, words: string) => {
    const at = placeInText(text, drawn, drawn.indexOf(words) + words.length);
    return at === null ? null : `${text.slice(0, at)}|${text.slice(at)}`;
  };

  it("is found in the text", () => {
    expect(place("Read every bug.", "Read every bug.", "Read ev")).toBe("Read ev|ery bug.");
    expect(place("Read every bug.", "Read every bug.", "")).toBe("|Read every bug.");
    expect(place("Read every bug.", "Read every bug.", "Read every bug.")).toBe("Read every bug.|");
  });

  it("is found past the marks that aren't drawn", () => {
    expect(place("- **Start** with the [customer list](/Sales/customers.csv).", "Start with the customer list.", "with")).toBe("- **Start** with| the [customer list](/Sales/customers.csv).");
    expect(place("## Every  Monday", "Every Monday", "Every ")).toBe("## Every  |Monday");
  });

  it("is nowhere when something else is drawn", () => {
    expect(place("Finish DEV-12 first.", "Finish DEV-12 Faster export first.", "first")).toBeNull();
  });

  it("knows where each block begins in the whole text", () => {
    const text = "Read every bug.\r\n\r\n  - Count the customers.\n```\nmake\n```\nPost it.";
    expect(textBlocks(text).map(({ start }) => text.slice(start, start + 4))).toEqual(["Read", "- Co", "```\n", "Post"]);
  });
});

describe("the first words of a line", () => {
  it("are the line as it reads, cut between two words", () => {
    expect(firstWords("Say when it was fixed.")).toBe("Say when it was fixed.");
    expect(firstWords("- **Start** with the [customer list](/Sales/customers.csv), then say what hurts them.")).toBe("Start with the customer list, then say…");
    expect(firstWords("Donaudampfschifffahrtsgesellschaftskapitänsmütze")).toBe("Donaudampfschifffahrtsgesellschaftskapit…");
  });
});

describe("two people in the same instructions", () => {
  const base = "Read every bug.\n\nStart with the customer.\n\nPost the list.";

  it("both keep the lines they wrote", () => {
    expect(mergedText(base, base.replace("Post the list.", "Post the list in #support."), base.replace("Start with the customer.", "Start with who it hurts."))).toBe("Read every bug.\n\nStart with who it hurts.\n\nPost the list in #support.");
    expect(mergedText(base, base, "Read one bug.")).toBe("Read one bug.");
    expect(mergedText(base, "Read one bug.", base)).toBe("Read one bug.");
  });

  it("have to say which stays where both wrote in the same line", () => {
    expect(mergedText(base, base.replace("customer", "bug"), base.replace("customer", "person"))).toBeNull();
    expect(mergedText(base, base.replace("customer", "bug"), base.replace("customer", "bug"))).toBe(base.replace("customer", "bug"));
  });
});
