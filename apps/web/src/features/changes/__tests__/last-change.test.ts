import { describe, expect, it } from "vitest";
import { parseDelimited } from "@/features/files/delimited";
import { changedBlocks } from "@/features/files/editor/page/changed-blocks";
import { createPageKit } from "@/features/files/editor/page/extensions";
import { pageContent, parsePage } from "@/features/files/editor/page/markdown-model";
import type { Author, Version } from "@/lib/storage/types";
import { changedCells, changedStretches, readLastChange, type LastChangeReader } from "../last-change";
import { lastChangeLabel } from "../use-last-change";

const alex: Author = { userId: "u_alex", name: "Alex Morgan", agent: null };
const riley: Author = { userId: "u_riley", name: "Riley Moore", agent: null };
const otterflo: Author = { ...alex, agent: { id: "otterflo", name: "Otterflo" }, runId: "r1" };
const me = alex.userId;

const START = Date.parse("2026-12-26T15:00:00.000Z");
const now = new Date(START + 6 * 3_600_000);

/** A file's saves, the oldest first: who, how many minutes after the first, and its text (or its size). */
type Save = [by: Author, minute: number, text: string, more?: Partial<Version>];

function file(saves: Save[], { kept = saves.length }: { kept?: number } = {}) {
  const read: number[] = [];
  const versions = saves.map(([createdBy, minute, text, more], index): Version => ({ nodeId: "plan", version: index + 1, size: text.length, contentHash: "", mediaType: null, createdAt: new Date(START + minute * 60_000).toISOString(), createdBy, restoredFrom: null, ...more })).reverse().slice(0, kept);
  const textAt = (version: number) => {
    read.push(version);
    return saves[version - 1]?.[2] ?? null;
  };
  const reader: LastChangeReader = {
    versions: async () => versions,
    text: async (version) => textAt(version),
    rows: async (version) => {
      const text = textAt(version);
      return text === null ? null : parseDelimited(text);
    },
  };
  return { reader, read };
}

const lastOf = (saves: Save[], options?: Parameters<typeof file>[1]) => readLastChange(file(saves, options).reader, { isSheet: false, me });

describe("whose change the bar marks", () => {
  it("is someone else's last stretch of saves, all of it", async () => {
    const change = await lastOf([
      [alex, 0, "One.\n\nTwo.\n\nThree.\n"],
      [riley, 60, "One!\n\nTwo.\n\nThree.\n"],
      [riley, 80, "One!\n\nTwo.\n\nThree!\n"],
    ]);
    expect(change).toMatchObject({ by: { name: "Riley Moore" }, at: "2026-12-26T16:20:00.000Z", version: 3, before: 1, sheet: null });
    expect(change!.hunks.map(({ start, lines }) => [start, lines])).toEqual([[1, 1], [5, 1]]);
  });

  it("is only that stretch, and not what they did before a break", async () => {
    const change = await lastOf([[alex, 0, "One.\nTwo.\n"], [riley, 60, "One!\nTwo.\n"], [riley, 91, "One!\nTwo!\n"]]);
    expect(change).toMatchObject({ version: 3, before: 2, hunks: [{ start: 2, lines: 1 }] });
  });

  it("is an agent's, also when it works for the reader", async () => {
    expect(await lastOf([[alex, 0, "One.\n"], [otterflo, 1, "Two.\n"]])).toMatchObject({ by: { agent: { name: "Otterflo" } }, version: 2, before: 1 });
  });

  it("is never the reader's own typing, on this computer or another", async () => {
    const own = file([[riley, 0, "One.\n"], [otterflo, 1, "Two.\n"], [alex, 2, "Three.\n"]]);
    expect(await readLastChange(own.reader, { isSheet: false, me })).toBeNull();
    // Nothing had to be read to know that.
    expect(own.read).toEqual([]);
    expect(await lastOf([[riley, 0, "One.\n"], [{ ...alex, device: "Alex's Mac" }, 2, "Three.\n"]])).toBeNull();
    // For anyone else it is a change like any other.
    expect(await readLastChange(own.reader, { isSheet: false, me: riley.userId })).toMatchObject({ by: { name: "Alex Morgan", agent: null }, before: 2 });
  });

  it("is an older version that someone put back, by itself", async () => {
    const change = await lastOf([[alex, 0, "One.\nTwo.\n"], [riley, 60, "One!\nTwo.\n"], [riley, 62, "One.\nTwo.\n", { restoredFrom: 1 }]]);
    expect(change).toMatchObject({ version: 3, before: 2, hunks: [{ start: 1, lines: 1 }] });
  });

  it("is nothing on a new file: all of it is new", async () => {
    const fresh = file([[otterflo, 0, "One.\n"], [otterflo, 5, "One.\nTwo.\n"]]);
    expect(await readLastChange(fresh.reader, { isSheet: false, me })).toBeNull();
    expect(fresh.read).toEqual([]);
    expect(await lastOf([])).toBeNull();
  });

  it("is nothing when nobody knows what was there before", async () => {
    // The list ends in the middle of that stretch.
    expect(await lastOf([[alex, 0, "One.\n"], [riley, 60, "Two.\n"], [riley, 61, "Three.\n"]], { kept: 2 })).toBeNull();
    const gone = file([[alex, 0, "One.\n"], [riley, 60, "Two.\n"]]);
    expect(await readLastChange({ ...gone.reader, text: async (version) => (version === 1 ? null : "Two.\n") }, { isSheet: false, me })).toBeNull();
  });

  it("isn't looked for in a file over a megabyte", async () => {
    const big = file([[alex, 0, "One.\n", { size: 1024 * 1024 + 1 }], [riley, 60, "Two.\n"]]);
    expect(await readLastChange(big.reader, { isSheet: false, me })).toBeNull();
    expect(big.read).toEqual([]);
  });

  it("passes on that the service is away, to try again", async () => {
    const { reader } = file([[alex, 0, "One.\n"], [riley, 60, "Two.\n"]]);
    await expect(readLastChange({ ...reader, text: () => Promise.reject(new Error("away")) }, { isSheet: false, me })).rejects.toThrow("away");
  });

  it("is read as rows in a sheet", async () => {
    const { reader } = file([[alex, 0, "Name,City\nSam,Austin\n"], [riley, 60, "Name,City\nSam,Boston\n"]]);
    const change = await readLastChange(reader, { isSheet: true, me });
    expect(change).toMatchObject({ hunks: [], sheet: { hunks: [{ row: 1, rows: 1 }], count: 1 } });
    expect([...change!.sheet!.cells]).toEqual(["1:1"]);
  });
});

describe("which lines", () => {
  const marks = (before: string, after: string) => changedStretches(before, after).map(({ start, lines }) => [start, lines]);

  it("are those that are new or say something else, without the empty ones around them", () => {
    expect(marks("One.\n\nTwo.\n", "One.\n\nNew.\n\nAnd more.\n\nTwo.\n")).toEqual([[3, 3]]);
    expect(marks("One.\n", "One.\n\nTwo.\n\n\n")).toEqual([[3, 1]]);
    expect(marks("One.\nTwo.\nThree.\n", "One.\nTwo!\nThree.\n")).toEqual([[2, 1]]);
  });

  it("are none where something was only taken out: what stands there now wasn't changed", () => {
    expect(marks("One.\n\nTwo.\n\nThree.\n", "One.\n\nThree.\n")).toEqual([]);
    // Words that went out of a line change that line.
    expect(marks("One and two.\n", "One.\n")).toEqual([[1, 1]]);
  });

  it("are none when only how lines end is another, or empty lines came or went", () => {
    expect(marks("One.\r\nTwo.\r\n", "One.\nTwo.\n")).toEqual([]);
    expect(marks("One.\nTwo.", "One.\nTwo.\n")).toEqual([]);
    expect(marks("One.\nTwo.\n", "One.\n\n\nTwo.\n")).toEqual([]);
    expect(marks("One.\r\nTwo.\r\nThree.\r\n", "One.\nTwo!\nThree.\n")).toEqual([[2, 1]]);
  });

  it("are counted as an editor counts them", () => {
    expect(marks("---\nstatus: todo\n---\nOne.\n", "---\nstatus: done\n---\nOne.\n")).toEqual([[2, 1]]);
    expect(marks("", "One.\nTwo.\n")).toEqual([[1, 2]]);
  });
});

describe("in a page", () => {
  const kit = createPageKit();
  /** The blocks, list items and table rows a bar stands beside. */
  const barsIn = (before: string, after: string) => {
    const source = parsePage(after, kit);
    const doc = kit.schema.nodeFromJSON(pageContent(source));
    return changedBlocks(doc, source, changedStretches(before, after)).map(({ from }) => doc.nodeAt(from)?.textContent);
  };
  const PAGE = "---\nstatus: draft\n---\n# Launch plan\n\nThe store opens on Friday.\n\n- Write the email\n- Ask Riley\n\n| Task | Who |\n| --- | --- |\n| Photos | Sam |\n| Pricing | Dana |\n\nLast words.\n";

  it("it stands beside what changed, and not beside what is around it", () => {
    const after = PAGE.replace("Friday", "Monday").replace("Ask Riley", "Ask Riley and Sam").replace("| Dana |", "| Casey |").replace("Last words.", "New.\n\nLast words.");
    expect(barsIn(PAGE, after)).toEqual(["The store opens on Monday.", "Ask Riley and Sam", "PricingCasey", "New."]);
  });

  it("there is none when a paragraph went, or only a property changed", () => {
    expect(barsIn(PAGE, PAGE.replace("The store opens on Friday.\n\n", ""))).toEqual([]);
    expect(barsIn(PAGE, PAGE.replace("draft", "done"))).toEqual([]);
  });
});

describe("which rows and cells", () => {
  const marks = (before: string, after: string) => {
    const { cells, hunks } = changedCells(parseDelimited(before), parseDelimited(after));
    return { cells: [...cells], rows: hunks.flatMap(({ row, rows }) => Array.from({ length: rows }, (_, index) => row + index)) };
  };
  const SHEET = "Name,City,Note\nSam,Austin,\nDana,Boston,\"Paid, late\"\nCasey,Denver,\n";

  it("are those that say something else, and all of a new row", () => {
    expect(marks(SHEET, SHEET.replace("Denver", "Reno"))).toEqual({ cells: ["3:1"], rows: [3] });
    expect(marks(SHEET, SHEET.replace("Casey", "Avery,Tulsa,\nCasey"))).toEqual({ cells: ["3:0", "3:1"], rows: [3] });
  });

  it("are only the new cells when a column came in the middle", () => {
    expect(marks(SHEET, "Name,Team,City,Note\nSam,Sales,Austin,\nDana,,Boston,\"Paid, late\"\nCasey,Design,Denver,\n")).toEqual({ cells: ["0:1", "1:1", "3:1"], rows: [0, 1, 3] });
  });

  it("are none after a sort, or when a row or a column went", () => {
    const [head, ...rows] = SHEET.trimEnd().split("\n");
    expect(marks(SHEET, [head, ...rows.reverse()].join("\n"))).toEqual({ cells: [], rows: [] });
    expect(marks(SHEET, SHEET.replace("Dana,Boston,\"Paid, late\"\n", ""))).toEqual({ cells: [], rows: [] });
    expect(marks(SHEET, "Name,City\nSam,Austin\nDana,Boston\nCasey,Denver\n")).toEqual({ cells: [], rows: [] });
  });

  it("have the name of a column in them", () => {
    expect(marks(SHEET, SHEET.replace("City", "Town"))).toEqual({ cells: ["0:1"], rows: [0] });
  });

  it("are all of them in a sheet that is another one now", () => {
    expect(marks(SHEET, "Part,Price\nBolt,2\n")).toEqual({ cells: ["0:0", "0:1", "1:0", "1:1"], rows: [0, 1] });
    expect(marks("", "Part,Price\nBolt,2\n").rows).toEqual([0, 1]);
  });

  it("are one stretch when they stand together", () => {
    const { hunks, count } = changedCells(parseDelimited(SHEET), parseDelimited(SHEET.replace("Austin", "Reno").replace("Boston", "Reno")));
    expect([hunks, count]).toEqual([[{ row: 1, rows: 2 }], 2]);
  });
});

describe("what the bar says", () => {
  // The words are this computer's own time.
  const at = (year: number, month: number, day: number, hour: number, minute: number) => new Date(year, month - 1, day, hour, minute);
  const said = (when: Date, by: Author = otterflo, today = at(2026, 12, 26, 21, 0)) => lastChangeLabel({ by, at: when.toISOString() }, today);

  it("names who and when", () => {
    expect(said(at(2026, 12, 26, 8, 49))).toBe("Changed by Otterflo at 8:49 AM");
    expect(said(at(2026, 12, 26, 0, 5), riley)).toBe("Changed by Riley Moore at 12:05 AM");
    expect(said(at(2026, 12, 25, 23, 55), riley)).toBe("Changed by Riley Moore on Friday at 11:55 PM");
    expect(said(at(2026, 12, 20, 16, 40), riley)).toBe("Changed by Riley Moore on Sunday at 4:40 PM");
    // A week ago was the same weekday.
    expect(said(at(2026, 12, 19, 16, 40), riley)).toBe("Changed by Riley Moore on December 19");
    expect(said(at(2025, 12, 3, 9, 0), riley)).toBe("Changed by Riley Moore on December 3, 2025");
  });

  it("isn't put off by a clock that is a little ahead, or a name that isn't known", () => {
    expect(said(at(2026, 12, 27, 0, 1), riley, at(2026, 12, 26, 23, 59))).toBe("Changed by Riley Moore at 12:01 AM");
    expect(said(at(2026, 12, 26, 8, 49), { ...riley, name: " " })).toBe("Changed by someone at 8:49 AM");
    expect(lastChangeLabel({ by: riley, at: "" }, now)).toBe("Changed by Riley Moore");
  });

  it("counts days and not hours when the clocks change", () => {
    // In March a day has 23 hours in Chicago: the day before is still the day before.
    expect(said(at(2026, 3, 7, 23, 30), riley, at(2026, 3, 8, 22, 0))).toBe("Changed by Riley Moore on Saturday at 11:30 PM");
  });
});
