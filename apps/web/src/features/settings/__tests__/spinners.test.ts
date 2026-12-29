import { describe, expect, it } from "vitest";

// Every page and dialog in settings, as source text.
const sources = import.meta.glob<string>("../*.tsx", { query: "?raw", import: "default", eager: true });

describe("settings spinners", () => {
  it("are neutral: the main color means an agent is working, and nothing here is an agent", () => {
    const spinners = Object.entries(sources).flatMap(([file, source]) =>
      [...source.matchAll(/<Spinner\b[^>]*>/g)].map((match) => ({ file, tag: match[0] })),
    );
    expect(Object.keys(sources).length).toBeGreaterThan(0);
    for (const { file, tag } of spinners) expect(tag, file).toContain('variant="current"');
  });
});
