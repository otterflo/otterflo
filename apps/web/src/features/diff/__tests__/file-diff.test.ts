import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import type { DiffFile, DiffLine } from "@otterflo/diff";
import { TURN_FILES } from "@/features/github/changes/fixtures";
import { FileDiff, type FileDiffProps } from "../file-diff";

/* One file's changes in a box of its own, as markup. */

const render = (props: FileDiffProps) => renderToStaticMarkup(createElement(FileDiff, props)).replaceAll("<!-- -->", "");
const rows = (html: string) => html.match(/data-diff-row="(add|del|context)"/g)?.length ?? 0;
const RATE = TURN_FILES[0]!;

/** The customer list as an agent left it: two imports first, then what the change is about. */
const list: DiffFile = (() => {
  const line = (kind: DiffLine["kind"], number: number, text: string): DiffLine => ({
    kind,
    oldLine: kind === "add" ? null : number,
    newLine: kind === "del" ? null : number,
    text,
    noNewline: false,
  });
  const lines = [
    line("context", 1, 'import { useState } from "react";'),
    line("del", 2, 'import { Button, Table } from "../components";'),
    line("add", 2, 'import { Button, RowSkeletons, Table } from "../components";'),
    ...Array.from({ length: 11 }, (_, i) => line("context", 3 + i, "")),
    line("context", 14, "export function CustomerList({ search }: Props) {"),
    line("del", 15, "  const { data, isLoading } = useCustomers({ search });"),
    line("del", 16, "  if (isLoading) return <Spinner />;"),
    ...Array.from({ length: 30 }, (_, i) => line("add", 15 + i, `  const page${i} = ${i};`)),
  ];
  return { ...RATE, path: "src/customers/customer-list.tsx", additions: 31, deletions: 3, hunks: [{ oldStart: 1, oldLines: 16, newStart: 1, newLines: 44, section: null, lines }] };
})();

describe("one file's changes", () => {
  it("has no scroller of its own up and down, so the page scrolls once", () => {
    const html = render({ file: RATE });
    expect(html).not.toMatch(/overflow-(y-)?(auto|scroll)/);
    expect(html).toContain("overflow-x-auto overflow-y-hidden");
  });

  it("starts at the first change that is more than an import, with the line before it", () => {
    const html = render({ file: list, lines: 9 });
    expect(rows(html)).toBe(9);
    expect(html.indexOf("export function CustomerList")).toBeLessThan(html.indexOf("useCustomers"));
    expect(html).not.toContain("RowSkeletons");
    // 34 lines changed, and 8 of them show.
    expect(html).toContain("26 more lines");
  });

  it("shows a short change whole, and everything without a limit", () => {
    expect(rows(render({ file: list }))).toBe(47);
    expect(render({ file: list, lines: 60 })).not.toContain("more line");
  });

  it("keeps a comment on a line that isn't shown yet for later", () => {
    const annotations = [
      { id: "here", anchor: { path: list.path, side: "RIGHT" as const, line: 16 }, render: () => "Here" },
      { id: "below", anchor: { path: list.path, side: "RIGHT" as const, line: 40 }, render: () => "Further down" },
    ];
    const html = render({ file: list, lines: 9, annotations });
    expect(html).toContain("Here");
    expect(html).not.toContain("Further down");
    expect(render({ file: list, annotations })).toContain("Further down");
  });

  it("says why there is nothing to show, and offers to read what can be read", () => {
    const big: DiffFile = { ...RATE, hunks: [], omitted: "too_large", additions: 12_000, deletions: 0 };
    expect(render({ file: big })).toContain("A big change, 12,000 lines changed");
    expect(render({ file: big })).not.toContain("Show it");
    expect(render({ file: big, loadFile: async (file) => file })).toContain("Show it");
    expect(render({ file: { ...RATE, hunks: [], binary: true }, loadFile: async (file) => file })).not.toContain("Show it");
  });

  it("is plain by default, in the colors of its language when asked", () => {
    expect(render({ file: RATE })).not.toContain("text-code-keyword");
    expect(render({ file: RATE, colored: true })).toContain("text-code-keyword");
  });
});
