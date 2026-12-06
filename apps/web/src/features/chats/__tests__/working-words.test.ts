import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { SpokenAs, WorkingWord } from "../working-word";
import { WORKING_SPOKEN, WORKING_WORDS, workingText, workingWord } from "../working-words";

/*
 * The otter words: the approved 32, one per run from its id (the same on every render, reload and
 * screen), spread across the whole list, and "Working" to screen readers, never the word.
 */

/** Run ids as the API makes them (UUIDs), one after another. */
const ids = (count: number) => Array.from({ length: count }, (_, index) => `4f1c2a9e-7b3d-4c1a-9e2f-${index.toString(16).padStart(12, "0")}`);

describe("the otter words", () => {
  it("are the 32 approved words, each once, in the approved order", () => {
    expect(WORKING_WORDS).toEqual([
      "Paddling",
      "Floating",
      "Diving",
      "Foraging",
      "Grooming",
      "Fluffing",
      "Cracking shells",
      "Juggling pebbles",
      "Holding hands",
      "Kelp-wrapping",
      "Sliding",
      "Porpoising",
      "Tumbling",
      "Romping",
      "Sculling",
      "Rock-tapping",
      "Clamming",
      "Whisker-twitching",
      "Chirping",
      "Belly-floating",
      "Twirling",
      "Stashing a rock",
      "Holting",
      "Flowing",
      "Rippling",
      "Eddying",
      "Riding the current",
      "Going with the flow",
      "Making waves",
      "Splashing",
      "Skimming",
      "Bubbling",
    ]);
    expect(new Set(WORKING_WORDS).size).toBe(32);
  });

  it("give each run one word from its id, the same on every render, reload and screen", () => {
    const id = "0b6e3d4c-2f1a-4e8b-9c7d-5a4f3e2d1c0b";
    expect(WORKING_WORDS).toContain(workingWord(id));
    // Another screen gets the same id in its own string: it says the same word.
    expect(workingWord(["0b6e3d4c", "2f1a", "4e8b", "9c7d", "5a4f3e2d1c0b"].join("-"))).toBe(workingWord(id));
    // Pinned: a change to the pick would give every run at work another word mid-run.
    expect(workingWord(id)).toBe("Rippling");
    expect(workingWord("9d2f7a61-38c4-4b0e-a5d9-1e6c8f3b2a47")).toBe("Eddying");
  });

  it("spread the runs across the whole list", () => {
    const counts = new Map<string, number>();
    for (const id of ids(3200)) counts.set(workingWord(id), (counts.get(workingWord(id)) ?? 0) + 1);
    expect(counts.size).toBe(32);
    // About 100 each: none rare, none taking over.
    for (const count of counts.values()) {
      expect(count).toBeGreaterThan(50);
      expect(count).toBeLessThan(150);
    }
    // Runs started together mostly differ.
    expect(new Set(ids(8).map(workingWord)).size).toBeGreaterThanOrEqual(5);
  });

  it("say plain Working for a run with no id yet", () => {
    expect(workingWord(null)).toBe("Working");
    expect(workingWord(undefined)).toBe("Working");
    expect(workingWord("")).toBe("Working");
    expect(workingText(null, " for 42s")).toEqual({ text: "Working for 42s", spoken: "Working for 42s" });
  });

  it("are Working to screen readers, never the word", () => {
    const [id] = ids(1);
    const word = workingWord(id);
    expect(WORKING_SPOKEN).toBe("Working");
    expect(workingText(id, " for 42s · $0.04")).toEqual({ text: `${word} for 42s · $0.04`, spoken: "Working for 42s · $0.04" });
    // An ellipsis stays where the label had one.
    expect(workingText(id, "…")).toEqual({ text: `${word}…`, spoken: "Working…" });
    for (const other of WORKING_WORDS) expect(workingText(id, " for 42s").spoken).not.toContain(other);

    // Drawn: the word is hidden from screen readers, and "Working" from sight.
    expect(renderToStaticMarkup(createElement(WorkingWord, { runId: id }))).toBe(`<span aria-hidden="true">${word}</span><span class="sr-only">Working</span>`);
    expect(renderToStaticMarkup(createElement(SpokenAs, { spoken: "Working for 42s", children: `${word} for 42s` }))).toBe(
      `<span aria-hidden="true">${word} for 42s</span><span class="sr-only">Working for 42s</span>`,
    );
    // With nothing to swap, plain words.
    expect(renderToStaticMarkup(createElement(WorkingWord, { runId: null }))).toBe("Working");
    expect(renderToStaticMarkup(createElement(SpokenAs, { spoken: undefined, children: "Thinking" }))).toBe("Thinking");
  });
});
