import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import type { DiffFile } from "@otterflo/diff";
import { BRANCH_FILES, TURN_FILES } from "@/features/github/changes/fixtures";
import { collapsedText, DiffView, fileBadge, type DiffViewProps } from "../diff-view";
import { DiffStat } from "../diff-stat";

/*
 * DiffView as markup (the web app's tests run without a DOM): unified and split, hidden lines,
 * collapsed files, "1 of 3", Viewed, annotations and the comment "+". The moves those controls
 * make are pure (../model.ts) and tested there.
 */

// React's markup puts `<!-- -->` between text pieces; the tests read the text as it shows.
const render = (props: Partial<DiffViewProps> & Pick<DiffViewProps, "files">) => renderToStaticMarkup(createElement(DiffView, { layout: "unified", ...props })).replaceAll("<!-- -->", "");
const rows = (html: string, kind: string) => html.split(`data-diff-row="${kind}"`).length - 1;
const RATE = TURN_FILES[0]!;
const SPEC = TURN_FILES[1]!;
const LOCK = BRANCH_FILES.find((file) => file.path === "pnpm-lock.yaml")!;
const LOGO = BRANCH_FILES.find((file) => file.path === "public/logo.png")!;

describe("unified", () => {
  it("stacks every file under its header, with both gutters and the marks", () => {
    const html = render({ files: TURN_FILES });
    for (const file of TURN_FILES) expect(html).toContain(`data-diff-file="${file.path}"`);
    // The folder dimmed, the name after it.
    expect(html).toContain('<span class="font-normal text-muted-foreground">src/middleware/</span>rate-limit.ts');
    expect(rows(html, "add")).toBe(TURN_FILES.reduce((sum, file) => sum + file.additions, 0));
    expect(rows(html, "del")).toBe(TURN_FILES.reduce((sum, file) => sum + file.deletions, 0));
    expect(html).toContain("−");
    expect(html).toContain("New file");
    // Gutters and marks never go along with copied text.
    expect(html).toMatch(/aria-hidden="true" class="w-\[38px\] shrink-0 text-right select-none/);
  });

  it("hides the lines between hunks behind Show N more lines, with the next hunk's header", () => {
    const html = render({ files: [RATE], loadContext: async () => [] });
    expect(html).toContain("Show 13 more lines");
    expect(html).toContain("@@ -38,5 +40,10 @@ export const defaults = {");
    expect(html).toContain("Show 15 more lines");
  });

  it("says how many lines are hidden when they can't be loaded", () => {
    const html = render({ files: [RATE] });
    expect(html).toContain("13 lines hidden");
    expect(html).not.toContain("Show 13 more lines");
  });

  it("colors code, until the diff is too big to", () => {
    expect(render({ files: [RATE] })).toContain("text-[#6D35C9]");
    const huge: DiffFile = {
      ...SPEC,
      path: "big.ts",
      hunks: [{ ...SPEC.hunks[0]!, lines: Array.from({ length: 20_001 }, (_, i) => ({ kind: "add" as const, oldLine: null, newLine: i + 1, text: "const a = 1;", noNewline: false })) }],
    };
    const html = render({ files: [huge], expanded: new Set(["big.ts"]) });
    expect(html).not.toContain("text-[#6D35C9]");
  });
});

describe("split", () => {
  it("draws a row per pair, old on the left and new on the right", () => {
    const html = render({ files: [RATE], layout: "split" });
    expect(rows(html, "pair")).toBeGreaterThan(0);
    expect(rows(html, "add")).toBe(0);
    // Every pair has a left: a line, or nothing facing an added line.
    expect(html.split('data-diff-side="LEFT"').length - 1 + countEmptyLeft(html)).toBe(rows(html, "pair"));
    // Each hunk's deletion faces its first addition; the other five additions face nothing.
    expect(countEmptyLeft(html)).toBe(7);
    expect(html).toContain('data-diff-side="RIGHT"');
  });
});

function countEmptyLeft(html: string): number {
  // An added line has nothing facing it on the left.
  return (html.match(/<div aria-hidden="true" class="min-w-0 flex-1 bg-muted\/70"><\/div>/g) ?? []).length;
}

describe("collapsed files", () => {
  it("starts lock files collapsed, with Show diff when the whole file can be loaded", () => {
    const html = render({ files: [LOCK], loadFile: async (file) => file });
    expect(html).toContain("Lock file · 1,204 lines changed");
    expect(html).toContain("Show diff");
    expect(html).toContain('aria-expanded="false"');
  });

  it("says why when the file can't be loaded", () => {
    expect(collapsedText({ ...LOCK, omitted: "too_large", generated: false }, { canLoadFile: false }).text).toBe("Not shown: too large to show here");
    expect(collapsedText(LOCK, { canLoadFile: false })).toEqual({ text: "Lock file · 1,204 lines changed · Not shown here", showDiff: false });
    expect(render({ files: [LOGO] })).toContain("Binary file changed");
  });

  it("badges new, deleted, renamed, binary, lock and generated files", () => {
    expect(fileBadge(SPEC)?.text).toBe("New file");
    expect(fileBadge({ ...RATE, status: "deleted" })?.text).toBe("Deleted");
    expect(fileBadge({ ...RATE, status: "renamed", oldPath: "src/limit.ts" })?.text).toBe("Renamed from src/limit.ts");
    expect(fileBadge(LOGO)?.text).toBe("Binary");
    expect(fileBadge(LOCK)?.text).toBe("Lock file");
    expect(fileBadge({ ...RATE, generated: true })?.text).toBe("Generated");
    expect(fileBadge(RATE)).toBeNull();
  });

  it("starts a file over 2,000 lines collapsed", () => {
    const big: DiffFile = { ...SPEC, path: "data.ts", hunks: [{ ...SPEC.hunks[0]!, lines: Array.from({ length: 2_001 }, (_, i) => ({ kind: "add" as const, oldLine: null, newLine: i + 1, text: "x", noNewline: false })) }] };
    const html = render({ files: [big] });
    expect(html).toContain("Large diff");
    expect(rows(html, "add")).toBe(0);
  });
});

describe("1 of 3", () => {
  it("counts files from the active one, on its header", () => {
    expect(render({ files: TURN_FILES, navigation: true })).toContain("1 of 3");
    const second = render({ files: TURN_FILES, navigation: true, activePath: SPEC.path });
    expect(second).toContain("2 of 3");
    expect(second.split('data-slot="diff-navigation"').length - 1).toBe(1);
  });

  it("has no arrows without navigation, and a disabled Previous on the first file", () => {
    expect(render({ files: TURN_FILES })).not.toContain("of 3");
    const html = render({ files: TURN_FILES, navigation: true });
    expect(html).toMatch(/aria-label="Previous file" aria-keyshortcuts="\[" disabled=""/);
    expect(html).not.toMatch(/aria-label="Next file" aria-keyshortcuts="\]" disabled=""/);
  });
});

describe("viewed", () => {
  it("shows the checkbox, collapses viewed files and opens ones that changed since", () => {
    const html = render({
      files: TURN_FILES,
      onToggleViewed: () => undefined,
      viewed: { [SPEC.path]: { viewed: true, stale: false }, "CHANGELOG.md": { viewed: true, stale: true } },
    });
    expect(html).toContain(`role="checkbox" aria-checked="true" aria-label="Viewed ${SPEC.path}"`);
    expect(html).toContain(`role="checkbox" aria-checked="false" aria-label="Viewed CHANGELOG.md"`);
    expect(html).toContain("Changed since you viewed it");
    // The viewed new file's 21 lines aren't drawn; the stale changelog's are.
    const spec = html.slice(html.indexOf(`data-diff-file="${SPEC.path}"`), html.indexOf('data-diff-file="CHANGELOG.md"'));
    expect(rows(spec, "add")).toBe(0);
    expect(rows(html.slice(html.indexOf('data-diff-file="CHANGELOG.md"')), "add")).toBe(2);
  });

  it("has no checkbox without onToggleViewed", () => {
    expect(render({ files: TURN_FILES })).not.toContain('role="checkbox"');
  });

  it("puts a dot on a file that is new to you", () => {
    expect(render({ files: TURN_FILES, newToYou: new Set(["CHANGELOG.md"]) }).split('aria-label="New to you"').length - 1).toBe(1);
  });
});

describe("annotations and comments", () => {
  it("draws a block under its line, marks the range, and puts outdated ones at the file's top", () => {
    const html = render({
      files: [RATE],
      annotations: [
        { id: "t1", anchor: { path: RATE.path, side: "RIGHT", line: 21, startSide: "RIGHT", startLine: 20 }, render: () => createElement("p", null, "Should this round up?") },
        { id: "t2", anchor: { path: RATE.path, side: "RIGHT", line: 3 }, outdated: true, render: () => createElement("p", null, "Old thread") },
      ],
    });
    const thread = html.indexOf('data-annotation="t1"');
    expect(thread).toBeGreaterThan(html.indexOf("res.setHeader"));
    expect(thread).toBeLessThan(html.indexOf("{ error:"));
    expect(html).toContain("Should this round up?");
    expect(html.match(/shadow-\[inset_2px_0_0_var\(--color-primary\)\]/g)).toHaveLength(2);
    expect(html.indexOf("On lines that changed since")).toBeLessThan(html.indexOf('data-annotation="t2"'));
    expect(html.indexOf('data-annotation="t2"')).toBeLessThan(html.indexOf('data-diff-row="add"'));
  });

  it("puts an annotation whose line is hidden after the gap that hides it", () => {
    const html = render({ files: [RATE], annotations: [{ id: "t3", anchor: { path: RATE.path, side: "RIGHT", line: 30 }, render: () => "Hidden line" }] });
    const gap = html.indexOf("13 lines hidden");
    expect(html.indexOf('data-annotation="t3"')).toBeGreaterThan(gap);
    expect(html.indexOf('data-annotation="t3"')).toBeLessThan(html.indexOf("windowMs:"));
  });

  it("offers a comment on each line when onAddComment is given", () => {
    expect(render({ files: [RATE] })).not.toContain("Comment on line");
    const html = render({ files: [RATE], onAddComment: () => undefined });
    expect(html).toContain('aria-label="Comment on line 18"');
    // A deleted line is commented on its old number.
    expect(html).toContain('aria-label="Comment on line 20"');
  });

  it("draws the file actions before Viewed", () => {
    const html = render({ files: [RATE], fileActions: (file) => createElement("button", { "aria-label": `Comment on ${file.path}` }), onToggleViewed: () => undefined });
    expect(html.indexOf(`Comment on ${RATE.path}`)).toBeLessThan(html.indexOf(`Viewed ${RATE.path}`));
  });
});

describe("empty and stats", () => {
  it("says so when nothing changed", () => {
    expect(render({ files: [], emptyText: "This turn changed nothing here" })).toContain("This turn changed nothing here");
  });

  it("writes +22 −4 in its colors, and leaves out a side that is 0 unless asked", () => {
    expect(renderToStaticMarkup(createElement(DiffStat, { additions: 22, deletions: 4 }))).toMatch(/text-success[^>]*>\+22<.*text-destructive[^>]*>−4</);
    expect(renderToStaticMarkup(createElement(DiffStat, { additions: 24, deletions: 0 }))).not.toContain("−0");
    expect(renderToStaticMarkup(createElement(DiffStat, { additions: 24, deletions: 0, zeros: true }))).toContain("−0");
  });
});
