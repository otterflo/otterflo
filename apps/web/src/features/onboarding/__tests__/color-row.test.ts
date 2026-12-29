import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { ACCENT_CHOICES } from "../brand";
import { ColorRow } from "../color-row";

const row = (colors: string[], choose: string | null) =>
  renderToStaticMarkup(createElement(ColorRow, { colors, choose, onChange: () => undefined, onRemove: () => undefined }));
const radios = (html: string) => [...html.matchAll(/role="radio" aria-checked="(\w+)" aria-label="(#\w+)"/g)].map(([, checked, color]) => ({ checked: checked === "true", color }));

describe("the colors of a company without any", () => {
  it("are a few to choose from, the first one taken", () => {
    const shown = radios(row([], ACCENT_CHOICES[0]));
    expect(shown.map(({ color }) => color)).toEqual([...ACCENT_CHOICES]);
    expect(shown.filter(({ checked }) => checked)).toEqual([{ checked: true, color: ACCENT_CHOICES[0] }]);
  });

  it("stay there to compare once one of them is picked", () => {
    const shown = radios(row([ACCENT_CHOICES[2]], ACCENT_CHOICES[0]));
    expect(shown).toHaveLength(ACCENT_CHOICES.length);
    expect(shown.filter(({ checked }) => checked)).toEqual([{ checked: true, color: ACCENT_CHOICES[2] }]);
  });

  it("are the company's own as soon as it has one", () => {
    const html = row(["#6D48D6"], ACCENT_CHOICES[0]);
    expect(radios(html)).toEqual([]);
    expect(html).toContain('aria-label="#6D48D6, the main color"');
  });
});

describe("colors that were found", () => {
  it("show as they are, also when there is only one and it is a common one", () => {
    const html = row([ACCENT_CHOICES[1]], null);
    expect(radios(html)).toEqual([]);
    expect(html).toContain(`aria-label="${ACCENT_CHOICES[1]}, the main color"`);
  });

  it("leave the choice, with nothing taken, once they are all gone", () => {
    const shown = radios(row([], null));
    expect(shown).toHaveLength(ACCENT_CHOICES.length);
    expect(shown.some(({ checked }) => checked)).toBe(false);
  });
});
