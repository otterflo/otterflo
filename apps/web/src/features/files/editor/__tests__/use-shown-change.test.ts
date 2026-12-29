import { describe, expect, it } from "vitest";
import { hunksShown } from "../use-shown-change";

const hunk = (start: number, lines = 1) => ({ start, lines, added: lines, removed: 0 });
const linesOf = (text: string, shown: string, ...hunks: Array<ReturnType<typeof hunk>>) => hunksShown(text, shown, hunks)?.map(({ start, lines }) => [start, lines]);

describe("the changed lines in the text a page shows", () => {
  const TASK = "---\ntitle: Launch\nstatus: todo\n---\n\nWrite the email.\n\nAsk Riley.\n";

  it("are the file's when it shows all of it", () => {
    expect(linesOf(TASK, TASK, hunk(3), hunk(6))).toEqual([[3, 1], [6, 1]]);
  });

  it("are counted from where it begins when it leaves out the properties", () => {
    expect(linesOf(TASK, "Write the email.\n\nAsk Riley.", hunk(6), hunk(8))).toEqual([[1, 1], [3, 1]]);
    // Only a property changed: nothing to see on the page.
    expect(linesOf(TASK, "Write the email.\n\nAsk Riley.", hunk(3))).toEqual([]);
    // A property and the first line, in one change.
    expect(linesOf(TASK, "Write the email.\n\nAsk Riley.", hunk(3, 4))).toEqual([[1, 1]]);
    expect(linesOf(TASK.replaceAll("\n", "\r\n"), "Write the email.\r\n\r\nAsk Riley.", hunk(8))).toEqual([[3, 1]]);
  });

  it("aren't known when it shows other words: a draft, or a text on its way out", () => {
    expect(hunksShown(TASK, "Write the email.\n\nAsk Riley and Sam.", [hunk(6)])).toBeNull();
    expect(hunksShown(TASK, "Riley.", [hunk(6)])).toBeNull();
    expect(hunksShown(TASK, "", [hunk(6)])).toBeNull();
  });
});
