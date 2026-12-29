import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { ChangeTags, changeTags, lineCount } from "../change-tags";

const texts = (input: Parameters<typeof changeTags>[0]) => changeTags(input).map((tag) => `${tag.tone} ${tag.text}`);

describe("a row's tags", () => {
  it("says lines when they were counted, and leaves out a side with none", () => {
    expect(texts({ changes: { added: 64, removed: 21, files: 3 } })).toEqual(["green +64", "red \u221221"]);
    expect(texts({ changes: { added: 9, removed: 0, files: 1 } })).toEqual(["green +9"]);
    expect(texts({ changes: { added: null, removed: 4, files: 1 } })).toEqual(["red \u22124"]);
  });

  it("falls back to the files, for changes nobody counts lines in", () => {
    expect(texts({ changes: { added: null, removed: null, files: 3 } })).toEqual(["blue 3 files"]);
    expect(texts({ changes: { added: 0, removed: 0, files: 1 } })).toEqual(["blue Changed"]);
  });

  it("has one thing to say when it waits for this person or is merged", () => {
    const changes = { added: 42, removed: 9, files: 2 };
    expect(texts({ waiting: true, merged: true, changes })).toEqual(["amber Waiting for you"]);
    expect(texts({ merged: true, changes })).toEqual(["green Merged"]);
  });

  it("stays quiet when nothing changed", () => {
    expect(texts({ changes: null })).toEqual([]);
    expect(texts({})).toEqual([]);
    expect(texts({ changes: { added: 0, removed: 0, files: 0 } })).toEqual([]);
    expect(renderToStaticMarkup(createElement(ChangeTags, { tags: [] }))).toBe("");
  });

  it("reads a sign and a number out in words", () => {
    expect(changeTags({ changes: { added: 1, removed: 1204, files: 1 } }).map((tag) => tag.label)).toEqual(["1 line added", "1,204 lines removed"]);
    const html = renderToStaticMarkup(createElement(ChangeTags, { tags: changeTags({ changes: { added: 64, removed: 0, files: 1 } }) }));
    expect(html).toContain('aria-hidden="true"');
    expect(html).toMatch(/\+64<\/span><span class="sr-only">64 lines added</);
  });
});

describe("a row's tags in a narrow side panel", () => {
  const icons = (input: Parameters<typeof changeTags>[0], size: "row" | "page") =>
    renderToStaticMarkup(createElement(ChangeTags, { tags: changeTags(input), size })).match(/<svg/g)?.length ?? 0;

  it("swaps words for an icon, and keeps every count", () => {
    expect(icons({ waiting: true }, "row")).toBe(1);
    expect(icons({ merged: true }, "row")).toBe(1);
    expect(icons({ changes: { added: null, removed: null, files: 1 } }, "row")).toBe(1);
    expect(icons({ changes: { added: null, removed: null, files: 3 } }, "row")).toBe(0);
    expect(icons({ changes: { added: 64, removed: 21, files: 3 } }, "row")).toBe(0);
  });

  it("has words alone on a page", () => {
    expect(icons({ waiting: true }, "page")).toBe(0);
  });
});

describe("line counts", () => {
  it("fit a tag", () => {
    expect([0, 999, 1000, 1204, 9949, 9950, 38_400].map(lineCount)).toEqual(["0", "999", "1K", "1.2K", "9.9K", "10K", "38K"]);
    // A folder of a million lines is a million, not "1000K".
    expect([999_499, 999_500, 1_204_000, 12_600_000].map(lineCount)).toEqual(["999K", "1M", "1.2M", "13M"]);
  });
});
