import { describe, expect, it } from "vitest";
import { changedLines, diffSheet, diffTextHunks } from "../diff";

describe("what changed in text", () => {
  const before = "# Plan\n\nGoals\n\n- one\n- two\n";

  it("finds added lines", () => {
    const after = `${before}\n## Risks\n\nChurn rose.\n`;
    const hunks = diffTextHunks(before, after);
    expect(hunks).toEqual([{ start: 7, lines: 4, added: 4, removed: 0 }]);
    expect([...changedLines(hunks)]).toEqual([7, 8, 9, 10]);
  });

  it("joins a removal and its replacement into one change", () => {
    const after = "# Plan\n\nGoals\n\n- one\n- three\n";
    expect(diffTextHunks(before, after)).toEqual([{ start: 6, lines: 1, added: 1, removed: 1 }]);
  });

  it("marks a pure removal at the line that followed it", () => {
    const after = "# Plan\n\n- one\n- two\n";
    expect(diffTextHunks(before, after)).toEqual([{ start: 3, lines: 0, added: 0, removed: 2 }]);
  });

  it("counts separate changes separately, and nothing for the same text", () => {
    const after = "# Plan 2\n\nGoals\n\n- one\n- two\n- four\n";
    expect(diffTextHunks(before, after).map((hunk) => hunk.start)).toEqual([1, 7]);
    expect(diffTextHunks(before, before)).toEqual([]);
  });

  it("makes one change of edits with only blank lines between them", () => {
    const risks = "# Risks\n\nChurn rose.\n\nCalls before launch.\n";
    const after = "# Risks\n\nChurn rose to 4.2%.\n\nCalls by December 5.\n";
    const hunks = diffTextHunks(risks, after);
    expect(hunks).toEqual([{ start: 3, lines: 3, added: 2, removed: 2 }]);
    expect([...changedLines(hunks)]).toEqual([3, 4, 5]);
  });
});

describe("what changed in a sheet", () => {
  const header = ["Account", "Owner", "Health"];
  const before = [header, ["Ferro & Sons", "Sam", ""], ["Halcyon Labs", "Dana", ""], ["Morrow & Co", "Sam", ""]];

  it("finds the changed cells of changed rows", () => {
    const after = [header, ["Ferro & Sons", "Sam", "At risk"], ["Halcyon Labs", "Dana", "Healthy"], ["Morrow & Co", "Sam", ""]];
    const changes = diffSheet(before, after);
    expect([...changes.cells]).toEqual(["1:2", "2:2"]);
    expect(changes.count).toBe(2);
    expect(changes.hunks).toEqual([{ row: 1, rows: 2 }]);
  });

  it("marks only the new row when one is inserted, not the rows under it", () => {
    const after = [header, ["Ferro & Sons", "Sam", ""], ["Quarry Labs", "Sam", "At risk"], ["Halcyon Labs", "Dana", ""], ["Morrow & Co", "Sam", ""]];
    const changes = diffSheet(before, after);
    expect([...changes.cells]).toEqual(["2:0", "2:1", "2:2"]);
    expect(changes.hunks).toEqual([{ row: 2, rows: 1 }]);
  });

  it("counts removed rows", () => {
    const after = [header, ["Ferro & Sons", "Sam", ""]];
    const changes = diffSheet(before, after);
    expect(changes.cells.size).toBe(0);
    expect(changes.count).toBe(2);
  });
});
