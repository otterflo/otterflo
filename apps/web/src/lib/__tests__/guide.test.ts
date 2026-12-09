import { describe, expect, it } from "vitest";
import { GUIDE_PAGES, guideUrl } from "../guide";

// The repository's docs, as text, from apps/web/src/lib/__tests__.
const ROOT = "../../../../..";
const docs = import.meta.glob<string>("../../../../../docs/**/*.md", { query: "?raw", import: "default", eager: true });
const guidePages = Object.keys(docs).filter((path) => path.startsWith(`${ROOT}/docs/guide/`));

/** Whether a relative link from one of the docs leads to a file (or a folder) that is there. */
function linkResolves(from: string, target: string): boolean {
  const path = new URL(target, `file://${from.slice(ROOT.length)}`).pathname;
  return path.endsWith("/") ? Object.keys(docs).some((file) => file.startsWith(`${ROOT}${path}`)) : `${ROOT}${path}` in docs;
}

describe("the user guide", () => {
  it("is the guide's front page, or one of its pages, in the open-source repository", () => {
    expect(guideUrl()).toBe("https://github.com/otterflo/otterflo/blob/main/docs/guide/README.md");
    expect(guideUrl("runner")).toBe("https://github.com/otterflo/otterflo/blob/main/docs/guide/runner.md");
    expect(guideUrl("desktop-app")).toBe("https://github.com/otterflo/otterflo/blob/main/docs/guide/desktop-app.md");
  });

  it("has a file for every page the app links to", () => {
    expect(`${ROOT}/docs/guide/README.md` in docs).toBe(true);
    for (const page of GUIDE_PAGES) expect(`${ROOT}/docs/guide/${page}.md` in docs, page).toBe(true);
  });

  it("links between its pages, and to the repository's other docs, by paths that are there", () => {
    expect(guidePages.length).toBe(GUIDE_PAGES.length + 1);
    for (const page of guidePages) {
      // Relative Markdown links: [words](path.md) or [words](path.md#part); addresses and anchors alone aren't files.
      for (const match of docs[page]!.matchAll(/\]\(([^)\s]+)\)/g)) {
        const target = match[1]!.split("#")[0]!;
        if (!target || /^[a-z]+:/i.test(target)) continue;
        expect(linkResolves(page, target), `${page} → ${target}`).toBe(true);
      }
    }
  });
});
