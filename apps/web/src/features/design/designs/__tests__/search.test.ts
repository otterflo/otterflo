import { describe, expect, it } from "vitest";
import type { DesignKindRef } from "../../kinds/design-kind";
import type { DesignEntry } from "../list";
import { countDesigns, isShown, pickDesigns, validateDesignsSearch } from "../search";

const entry = (id: string, more: Partial<DesignEntry> = {}, rootId = "engineering"): DesignEntry => ({
  node: { id, rootId } as DesignEntry["node"],
  stem: id,
  folderPath: "/Hardware",
  updatedAt: "2026-12-13T09:00:00Z",
  updatedBy: { userId: "u_alex", name: "Alex Morgan", agent: null },
  ...more,
});

describe("what the page of designs shows", () => {
  const designs = [entry("posts", {}, "marketing"), entry("bracket"), entry("board"), entry("Lid"), entry("later"), entry("reading"), entry("Acme brand kit", { isKit: true }, "general")];
  const kinds = new Map<string, DesignKindRef>([
    ["posts", { id: "ui" }],
    ["bracket", { id: "cad" }],
    ["board", { id: "pcb" }],
    ["Lid", { id: "cad" }],
    ["later", { id: "unknown", name: "sheet-metal" }],
  ]);
  const names = (options: Parameters<typeof pickDesigns>[2]) => pickDesigns(designs, kinds, options).map((design) => design.stem);

  it("counts each kind; All counts every design, those still being read, unknown kinds and brand kits included", () => {
    expect(countDesigns(designs, kinds)).toEqual({ all: 7, ui: 1, pcb: 1, cad: 2, kits: 1 });
  });

  it("shows the designs of one kind only", () => {
    expect(names({ shown: "cad" })).toEqual(["bracket", "Lid"]);
    expect(names({ shown: "pcb" })).toEqual(["board"]);
    expect(names({ shown: "ui" })).toEqual(["posts"]);
    expect(names({ shown: "kits" })).toEqual(["Acme brand kit"]);
    expect(names({ shown: "all" })).toHaveLength(7);
    expect(isShown(entry("reading"), undefined, "ui")).toBe(false);
  });

  it("shows one team's, and both together", () => {
    expect(names({ shown: "all", rootId: "marketing" })).toEqual(["posts"]);
    expect(names({ shown: "all", rootId: "engineering" })).toEqual(["bracket", "board", "Lid", "later", "reading"]);
    expect(names({ shown: "cad", rootId: "marketing" })).toEqual([]);
  });

  it("keeps them as they come, or puts them by name", () => {
    expect(names({ shown: "all" })[0]).toBe("posts");
    expect(names({ shown: "all", sort: "name" })).toEqual(["Acme brand kit", "board", "bracket", "later", "Lid", "posts", "reading"]);
  });

  it("reads what the address says, and nothing it doesn't know", () => {
    expect(validateDesignsSearch({ show: "cad", sort: "name", team: "4f0e2b1c-1111" })).toEqual({ show: "cad", sort: "name", team: "4f0e2b1c-1111" });
    expect(validateDesignsSearch({ show: "all", sort: "newest", team: 4 })).toEqual({});
    expect(validateDesignsSearch({ show: "sculptures", team: "<b>" })).toEqual({});
  });
});
