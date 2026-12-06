import { describe, expect, it } from "vitest";
import { readsLikeQuestion } from "../question";

describe("when a query reads like a question", () => {
  it("ends with a question mark", () => {
    expect(readsLikeQuestion("When does Fernway launch?")).toBe(true);
    expect(readsLikeQuestion("budget?")).toBe(true);
    expect(readsLikeQuestion("  launch plan ?  ")).toBe(true);
    expect(readsLikeQuestion("?")).toBe(false);
  });

  it("starts with a question word and has three words or more", () => {
    expect(readsLikeQuestion("who approves the announcement")).toBe(true);
    expect(readsLikeQuestion("What's the Q4 budget")).toBe(true);
    expect(readsLikeQuestion("Should we move the launch")).toBe(true);
    expect(readsLikeQuestion("how many seats")).toBe(true);
    // Too short to be more than a search for the word.
    expect(readsLikeQuestion("when")).toBe(false);
    expect(readsLikeQuestion("is launch")).toBe(false);
    // A question word inside, not first.
    expect(readsLikeQuestion("launch plan when")).toBe(false);
  });

  it("is a long sentence of plain words", () => {
    expect(readsLikeQuestion("tell me everything we decided about the spring launch emails")).toBe(true);
    expect(readsLikeQuestion("the spring launch emails")).toBe(false);
    // Quotes, code and paths are searches, however long.
    expect(readsLikeQuestion('"launch day" announcement blog post socials email one and two')).toBe(false);
    expect(readsLikeQuestion("const launch = getLaunchDate(plan) and then the other things too")).toBe(false);
    expect(readsLikeQuestion("/Marketing/plans/spring launch emails draft one two three")).toBe(false);
  });

  it("is nothing for an empty query or punctuation", () => {
    expect(readsLikeQuestion("")).toBe(false);
    expect(readsLikeQuestion("   ")).toBe(false);
    expect(readsLikeQuestion("!!! ???")).toBe(false);
  });
});
