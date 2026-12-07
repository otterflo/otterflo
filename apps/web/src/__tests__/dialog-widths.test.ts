import { describe, expect, it } from "vitest";

// Every screen's source as text, read from disk.
const fs = "node:fs";
const { readFileSync, readdirSync } = (await import(/* @vite-ignore */ fs)) as {
  readFileSync: (path: URL, encoding: "utf8") => string;
  readdirSync: (path: URL, options: { recursive: true }) => string[];
};
const root = new URL("../", import.meta.url);
const sources = readdirSync(root, { recursive: true })
  .filter((name) => name.endsWith(".tsx") && !name.includes("__tests__"))
  .map((name) => ({ name, source: readFileSync(new URL(name, root), "utf8") }));

describe("alert dialogs' widths", () => {
  it("set with the size variant, so a wider dialog isn't held at the default 384px and cut off on the right", () => {
    // AlertDialogContent's own `data-[size=default]:sm:max-w-96` outranks a plain `sm:max-w-*`, and
    // tailwind-merge keeps both: the content then overflows the narrower box (the workspace URL dialog).
    const plain: string[] = [];
    for (const { name, source } of sources) {
      for (const [, classes] of source.matchAll(/<AlertDialogContent[^>]*className="([^"]*)"/g)) {
        if (/(^|\s)sm:max-w-/.test(classes!)) plain.push(`${name}: ${classes}`);
      }
    }
    expect(plain).toEqual([]);
  });
});
