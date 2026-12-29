import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import type { DiffFile } from "@otterflo/diff";
import { BRANCH_FILES, TURN_FILES } from "@/features/github/changes/fixtures";
import { DiffView, fileBadge, type DiffViewProps } from "../diff-view";
import { DiffStat } from "../diff-stat";
import { withoutLines } from "../model";
import { PIECE_ROWS } from "../near";

/*
 * Every changed file one after the other, as markup (the web app's tests run without a DOM): one under
 * the other and side by side, lines nobody changed, files that start closed, "1 of 3", Viewed, what
 * people wrote on lines. The moves its controls make are pure (../model.ts) and tested there.
 */

// React's markup puts `<!-- -->` between text pieces; the tests read the text as it shows.
const render = (props: Partial<DiffViewProps> & Pick<DiffViewProps, "files">) => renderToStaticMarkup(createElement(DiffView, { layout: "unified", ...props })).replaceAll("<!-- -->", "");
const rows = (html: string, kind: string) => html.split(`data-diff-row="${kind}"`).length - 1;
const RATE = TURN_FILES[0]!;
const SPEC = TURN_FILES[1]!;
const LOCK = BRANCH_FILES.find((file) => file.path === "pnpm-lock.yaml")!;
const LOGO = BRANCH_FILES.find((file) => file.path === "public/logo.png")!;
/** A new file with this many lines. */
const long = (lines: number, text = "const a = 1;"): DiffFile => ({
  ...SPEC,
  path: "big.ts",
  additions: lines,
  hunks: [{ ...SPEC.hunks[0]!, newLines: lines, lines: Array.from({ length: lines }, (_, i) => ({ kind: "add" as const, oldLine: null, newLine: i + 1, text, noNewline: false })) }],
});

describe("one under the other", () => {
  it("draws every file under its name, with a number and a sign before each line", () => {
    const html = render({ files: TURN_FILES });
    for (const file of TURN_FILES) expect(html).toContain(`data-diff-file="${file.path}"`);
    // The name first: when there is no room, the folder is cut before it.
    expect(html.indexOf(">rate-limit.ts</span>")).toBeLessThan(html.indexOf(">src/middleware</span>"));
    expect(rows(html, "add")).toBe(TURN_FILES.reduce((sum, file) => sum + file.additions, 0));
    expect(rows(html, "del")).toBe(TURN_FILES.reduce((sum, file) => sum + file.deletions, 0));
    expect(html).toContain("New file");
    // The number and the sign never go along with copied code.
    expect(html).toMatch(/class="w-\(--numbers\)[^"]*select-none[^"]*">18<\/span><span class="w-6[^"]*select-none/);
  });

  it("keeps the lines between two changes behind a bar, with the function that comes next", () => {
    const html = render({ files: [RATE], loadContext: async () => [] });
    expect(html).toContain("Show 13 lines");
    expect(html).toContain("export const defaults = {");
    expect(html).not.toContain("@@");
    expect(html).toContain("Show 15 lines");
  });

  it("says how many lines are missing when they can't be read", () => {
    const html = render({ files: [RATE] });
    expect(html).toContain("13 lines not shown");
    expect(html).not.toContain("Show 13 lines");
  });

  it("colors code, but not prose, and not a line that was squeezed into thousands of characters", () => {
    expect(render({ files: [RATE] })).toContain("text-code-keyword");
    expect(render({ files: [{ ...long(3), path: "notes.md" }] })).not.toContain("text-code-keyword");
    const squeezed = render({ files: [long(1, "const a = 1;".repeat(1_000))] });
    expect(squeezed).not.toContain("text-code-keyword");
    expect(squeezed).toContain("and 10,000 more characters");
  });

  it("draws one piece of a long file, and keeps the room of the others", () => {
    const html = render({ files: [long(1_000)] });
    expect(rows(html, "add")).toBe(PIECE_ROWS);
    expect(html.match(/style="height:calc\(200 \* var\(--code-leading\) \+ 400px\)"/g)).toHaveLength(4);
  });

  it("draws the lines of the first files only, and the names of all", () => {
    const files = Array.from({ length: 300 }, (_, i) => ({ ...long(10), path: `src/${i}.ts` }));
    const html = render({ files });
    expect(html.split("data-diff-file=").length - 1).toBe(300);
    expect(rows(html, "add")).toBe(60);
  });
});

describe("side by side", () => {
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
  return (html.match(/<div aria-hidden="true" class="min-w-0 flex-1 bg-muted"><\/div>/g) ?? []).length;
}

describe("files that start closed", () => {
  it("starts lock files closed, and shows them when the whole file can be read", () => {
    const html = render({ files: [LOCK], loadFile: async (file) => file });
    expect(html).toContain("Lock file, 1,204 lines changed");
    expect(html).toContain("Show it");
    expect(html).toContain('aria-expanded="false"');
    expect(render({ files: [LOCK] })).not.toContain("Show it");
  });

  it("says why there are no lines", () => {
    const without = (file: Partial<DiffFile>) => withoutLines({ ...RATE, hunks: [], ...file })?.text;
    expect(withoutLines(RATE)).toBeNull();
    expect(without({ omitted: "too_large" })).toBe("A big change, 11 lines changed");
    expect(without({ omitted: "not_kept" })).toBe("Its lines aren't kept anymore");
    expect(without({ status: "renamed", oldPath: "src/limit.ts" })).toBe("Renamed, and nothing in it changed");
    expect(without({ status: "added" })).toBe("An empty file");
    expect(without({ mode: { old: "100644", new: "100755" } })).toBe("Only its permissions changed, from 100644 to 100755");
    expect(render({ files: [LOGO] })).toContain("This isn&#x27;t text, so there are no lines to show");
  });

  it("says what happened to the file itself", () => {
    expect(fileBadge(SPEC)).toEqual({ text: "New file", tone: "green" });
    expect(fileBadge({ ...RATE, status: "deleted" })).toEqual({ text: "Deleted", tone: "red" });
    expect(fileBadge({ ...RATE, status: "renamed", oldPath: "src/limit.ts" })?.text).toBe("Renamed");
    expect(render({ files: [{ ...RATE, status: "renamed", oldPath: "src/limit.ts" }] })).toContain("src/limit.ts before");
    expect(fileBadge(LOGO)?.text).toBe("Not text");
    expect(fileBadge(LOCK)?.text).toBe("Lock file");
    expect(fileBadge({ ...RATE, generated: true })?.text).toBe("Made by a tool");
    expect(fileBadge(RATE)).toBeNull();
  });

  it("starts a file over 2,000 lines closed", () => {
    const html = render({ files: [long(2_001)] });
    expect(html).toContain("A long file, 2,001 lines changed");
    // Its lines are here already, so nothing has to be read to show them.
    expect(html).toContain("Show it");
    expect(rows(html, "add")).toBe(0);
  });

  it("says when a file has no line end, on the line itself", () => {
    const file = long(1);
    expect(render({ files: [{ ...file, hunks: [{ ...file.hunks[0]!, lines: [{ ...file.hunks[0]!.lines[0]!, noNewline: true }] }] }] })).toContain("No line end after this");
  });
});

describe("1 of 3", () => {
  it("counts files from the one in view, on its header", () => {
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
  it("shows the checkbox, closes viewed files and opens ones that changed since", () => {
    const html = render({
      files: TURN_FILES,
      onToggleViewed: () => undefined,
      viewed: { [SPEC.path]: { viewed: true, stale: false }, "CHANGELOG.md": { viewed: true, stale: true } },
    });
    const checked = (path: string) => new RegExp(`<[^>]*role="checkbox"[^>]*aria-label="Viewed ${path}"[^>]*>`).exec(html)?.[0].includes('aria-checked="true"');
    expect(checked(SPEC.path)).toBe(true);
    expect(checked("CHANGELOG.md")).toBe(false);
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

describe("what people write on lines", () => {
  it("draws a block under its line, marks the lines, and puts outdated ones at the file's top", () => {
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
    expect(html.match(/shadow-\[inset_2px_0_0_var\(--primary\)\]/g)).toHaveLength(2);
    expect(html.indexOf("On lines that changed since")).toBeLessThan(html.indexOf('data-annotation="t2"'));
    expect(html.indexOf('data-annotation="t2"')).toBeLessThan(html.indexOf('data-diff-row="add"'));
  });

  it("puts a block whose line is hidden after the bar that hides it", () => {
    const html = render({ files: [RATE], annotations: [{ id: "t3", anchor: { path: RATE.path, side: "RIGHT", line: 30 }, render: () => "Hidden line" }] });
    const gap = html.indexOf("13 lines not shown");
    expect(html.indexOf('data-annotation="t3"')).toBeGreaterThan(gap);
    expect(html.indexOf('data-annotation="t3"')).toBeLessThan(html.indexOf("windowMs:"));
  });

  it("draws the piece of a long file that someone wrote in, however far away it is", () => {
    const html = render({ files: [long(1_000)], annotations: [{ id: "far", anchor: { path: "big.ts", side: "RIGHT", line: 900 }, render: () => "Far away" }] });
    expect(html).toContain("Far away");
    expect(rows(html, "add")).toBe(2 * PIECE_ROWS);
  });

  it("offers a comment and a question on each line, with one stop for Tab each", () => {
    expect(render({ files: [RATE] })).not.toMatch(/Comment on line|Ask about line/);
    const html = render({ files: [RATE], onAddComment: () => undefined, onAsk: () => undefined });
    expect(html).toContain('aria-label="Comment on line 18"');
    // A deleted line goes by its old number.
    expect(html).toContain('aria-label="Comment on line 20"');
    expect(html).toContain('aria-label="Ask about line 18"');
    expect(html.match(/data-line-tool="comment" tabindex="0"/g)).toHaveLength(1);
    expect(html.match(/data-line-tool="ask" tabindex="0"/g)).toHaveLength(1);
  });

  it("puts a ring round the lines the message box is about", () => {
    const html = render({ files: [RATE], pointed: { path: RATE.path, side: "RIGHT", line: 21, startSide: "RIGHT", startLine: 19 } });
    // Lines 19 to 21, and the old one that stood between them.
    expect(html.match(/data-pointed=""/g)).toHaveLength(4);
    // The ring is a shadow, which high contrast takes away.
    expect(html.match(/data-pointed="" class="[^"]* forced-colors:border-(2|x-2)/g)).toHaveLength(4);
    expect(render({ files: [RATE], pointed: { path: "other.ts", side: "RIGHT", line: 21 } })).not.toContain("data-pointed");
  });

  it("draws the file's own buttons before Viewed", () => {
    const html = render({ files: [RATE], fileActions: (file) => createElement("button", { "aria-label": `Ask about ${file.path}` }), onToggleViewed: () => undefined });
    expect(html.indexOf(`Ask about ${RATE.path}`)).toBeLessThan(html.indexOf(`Viewed ${RATE.path}`));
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
