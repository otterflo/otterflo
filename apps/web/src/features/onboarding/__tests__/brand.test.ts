import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { BrandAvatar, lostOnPage, onSheet, squareLetters } from "../brand";
import { logoGround, ON_WHITE } from "../logo-ground";

describe("the letters of a company without a logo", () => {
  it("are a short name whole, and otherwise its first letters", () => {
    expect(squareLetters("Acme")).toEqual({ text: "Acme", size: 40 });
    expect(squareLetters("  IBM ")).toEqual({ text: "IBM", size: 40 });
    expect(squareLetters("Tesla").size).toBeLessThan(40);
    expect(squareLetters("Northwind")).toEqual({ text: "N", size: 56 });
    expect(squareLetters("harbor and hollow")).toEqual({ text: "HH", size: 56 });
  });

  it("count as people count them, in any script", () => {
    expect(squareLetters("👩‍👩‍👧‍👦")).toEqual({ text: "👩‍👩‍👧‍👦", size: 56 });
    expect(squareLetters("👩🏽‍🚀 Lab").text).toBe("👩🏽‍🚀L");
    expect(squareLetters("شركة").text).toBe("شركة");
    expect(squareLetters("").text).toBe("");
  });

  it("are one in the small square, and never half of one", () => {
    const small = (name: string) => renderToStaticMarkup(createElement(BrandAvatar, { name })).replace(/<[^>]+>/g, "");
    expect(["Acme", " otter bay", "👩🏽‍🚀 Lab", " "].map(small)).toEqual(["A", "O", "👩🏽‍🚀", "?"]);
  });
});

describe("a color the page would swallow", () => {
  it("is nearly white by day, and nearly black at night", () => {
    expect(lostOnPage("#FFFFFF")).toEqual({ day: true, night: false });
    expect(lostOnPage("#F1EDFB")).toEqual({ day: true, night: false });
    expect(lostOnPage("#1B1230")).toEqual({ day: false, night: true });
    expect(lostOnPage("#6D48D6")).toEqual({ day: false, night: false });
    expect(lostOnPage("#F6C453")).toEqual({ day: false, night: false });
  });

  it("gets an edge there, and nowhere else", () => {
    expect(onSheet("#FFFFFF")).toEqual({ backgroundColor: "#FFFFFF", borderColor: "light-dark(#E1E3E9, transparent)" });
    expect(onSheet("#000000")).toEqual({ backgroundColor: "#000000", borderColor: "light-dark(transparent, #505050)" });
    expect(onSheet("#6D48D6").borderColor).toBe("transparent");
  });
});

/** A picture of `side` by `side`: one color for the mark in its middle, another for the rest. */
function picture(mark: number[], rest: number[], side = 8): number[] {
  const middle = (at: number) => at >= side / 4 && at < (side * 3) / 4;
  return Array.from({ length: side * side }, (_, at) => (middle(at % side) && middle(Math.floor(at / side)) ? mark : rest)).flat();
}
const CLEAR = [0, 0, 0, 0];
const WHITE = [255, 255, 255, 255];

describe("what a logo stands on", () => {
  it("is its own ground when it has one", () => {
    expect(logoGround(picture(WHITE, [31, 122, 77, 255]), 8, 8, "#6D48D6")).toEqual({ color: "#1F7A4D", full: true });
    expect(logoGround(picture([31, 122, 77, 255], WHITE), 8, 8, "#6D48D6")).toEqual({ color: "#FFFFFF", full: true });
  });

  it("is white under a cut-out one", () => {
    expect(logoGround(picture([31, 122, 77, 255], CLEAR), 8, 8, "#6D48D6")).toEqual(ON_WHITE);
    expect(logoGround(picture([0, 0, 0, 255], CLEAR), 8, 8, "#FFFFFF")).toEqual(ON_WHITE);
  });

  it("is the main color under a white one, and ink when that is light too", () => {
    expect(logoGround(picture(WHITE, CLEAR), 8, 8, "#6D48D6")).toEqual({ color: "#6D48D6", full: false });
    expect(logoGround(picture(WHITE, CLEAR), 8, 8, "#F6C453")).toEqual({ color: "#0E0F12", full: false });
  });

  it("is white when there is nothing to see", () => {
    expect(logoGround(picture(CLEAR, CLEAR), 8, 8, "#6D48D6")).toEqual(ON_WHITE);
  });
});
