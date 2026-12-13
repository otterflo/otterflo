import { describe, expect, it } from "vitest";
import type { DesignKindRef } from "../../kinds/design-kind";
import { filterByKind, inFilter, kindCounts } from "../kind-filter";
import type { DesignEntry } from "../list";

const entry = (id: string): DesignEntry => ({ node: { id } as DesignEntry["node"], stem: id, folderPath: "/Hardware", updatedAt: "2026-12-13T09:00:00Z" });

describe("the Designs list's kind tabs", () => {
  const designs = ["posts", "bracket", "board", "lid", "later", "reading"].map(entry);
  const kinds = new Map<string, DesignKindRef>([
    ["posts", { id: "ui" }],
    ["bracket", { id: "cad" }],
    ["board", { id: "pcb" }],
    ["lid", { id: "cad" }],
    ["later", { id: "unknown", name: "sheet-metal" }],
  ]);

  it("counts each kind; All counts every design, those still being read and unknown kinds included", () => {
    expect(kindCounts(designs, kinds)).toEqual({ all: 6, ui: 1, pcb: 1, cad: 2 });
  });

  it("shows a tab's designs only", () => {
    expect(filterByKind(designs, kinds, "cad").map((design) => design.stem)).toEqual(["bracket", "lid"]);
    expect(filterByKind(designs, kinds, "pcb").map((design) => design.stem)).toEqual(["board"]);
    expect(filterByKind(designs, kinds, "ui").map((design) => design.stem)).toEqual(["posts"]);
    expect(filterByKind(designs, kinds, "all")).toHaveLength(6);
    expect(inFilter(undefined, "ui")).toBe(false);
  });
});
