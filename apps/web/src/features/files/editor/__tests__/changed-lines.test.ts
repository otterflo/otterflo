import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { changedCells } from "@/features/changes/last-change";
import { SheetView } from "../sheet-view";
import { CodeView } from "../text-views";

const LABEL = "Changed by Otterflo at 8:49 AM";
const barsIn = (html: string) => [...html.matchAll(/<span[^>]*data-slot="changed-bar"[^>]*>/g)].map(([bar]) => bar);

describe("the bar beside the lines of a file that changed last", () => {
  const code = (hunks?: Array<{ start: number; lines: number }>) =>
    renderToStaticMarkup(createElement(CodeView, { text: "one\ntwo\nthree\nfour\n", change: hunks ? { label: LABEL, hunks: hunks.map((hunk) => ({ ...hunk, added: hunk.lines, removed: 0 })) } : null }));

  it("is one for each stretch, as high as its lines, and says who and when", () => {
    const html = code([{ start: 1, lines: 1 }, { start: 3, lines: 2 }]);
    expect(barsIn(html).map((bar) => /height:([^"]+)/.exec(bar)?.[1])).toEqual(["calc(1lh - 2px)", "calc(2lh - 2px)"]);
    expect(barsIn(html).every((bar) => bar.includes(`aria-label="${LABEL}"`) && bar.includes(`title="${LABEL}"`))).toBe(true);
    // What someone who follows an agent is taken to.
    expect(html.match(/data-hunk-index="\d"/g)).toEqual(['data-hunk-index="0"', 'data-hunk-index="1"']);
  });

  it("isn't there when nobody else changed the file", () => {
    expect(barsIn(code())).toEqual([]);
    expect(barsIn(code([]))).toEqual([]);
  });
});

describe("the bar beside the rows of a sheet that changed last", () => {
  const before = [["SKU", "On hand", "Reorder"], ["DN-01", "16", "0"], ["DN-02", "56", "0"], ["PA-02", "24", "0"]];
  const after = [["SKU", "On hand", "Reorder"], ["DN-01", "16", "24"], ["DN-02", "56", "0"], ["PA-02", "24", "16"]];
  const rowsIn = (html: string) => html.split('role="row"').slice(1).map((row) => row.split('aria-hidden="true" class="flex h-7')[0]!);

  it("stands in the number of each row that changed, and its cells say it to a reader", () => {
    const html = renderToStaticMarkup(createElement(SheetView, { rows: after, change: { sheet: changedCells(before, after), label: LABEL } }));
    expect(barsIn(html)).toHaveLength(2);
    const rows = rowsIn(html);
    expect(rows.map((row) => row.includes('data-slot="changed-bar"'))).toEqual([false, true, false, true]);
    expect(rows[1]!.match(new RegExp(`aria-description="${LABEL}"`, "g"))).toHaveLength(1);
    // The values look as they do in any row.
    expect(html).not.toMatch(/underline|text-agent-foreground/);
    // The table's own size under it.
    expect(html).toContain("3 rows");
  });

  it("isn't there when nobody else changed the sheet", () => {
    expect(barsIn(renderToStaticMarkup(createElement(SheetView, { rows: after })))).toEqual([]);
  });
});
