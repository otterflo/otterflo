import { describe, expect, it } from "vitest";
import type { Version } from "@/lib/storage/types";
import { parseDelimited, formatDelimited, columnLetter } from "../delimited";
import { fileKind, isSheetKind, isTextKind } from "../file-kinds";
import { groupVersions, versionTime } from "../history";

const sam = { userId: "u_sam", name: "Sam Taylor", agent: null };
const claude = { userId: "u_alex", name: "Alex Morgan", agent: { id: "claude-code", name: "Claude Code" } };

function version(n: number, createdAt: string, createdBy: Version["createdBy"], restoredFrom: number | null = null): Version {
  return { nodeId: "sheet", version: n, size: 1, contentHash: "a".repeat(64), createdAt, createdBy, restoredFrom };
}

// Saturday 21 November 2026, 15:00 local time.
const now = new Date(2026, 10, 21, 15, 0, 0);
const at = (day: number, hour: number, minute = 0) => new Date(2026, 10, day, hour, minute).toISOString();

const groups = (versions: Version[]) => groupVersions(versions).map((group) => group.map(({ version: number }) => number));

describe("a file's versions, change by change", () => {
  it("puts what one person saved in one go together, and ends that at midnight", () => {
    expect(
      groups([
        version(6, at(21, 14, 59), claude),
        version(5, at(21, 14, 40), sam),
        version(4, at(21, 14, 30), sam),
        version(3, at(21, 0, 10), sam),
        version(2, at(20, 23, 55), sam),
        version(1, at(9, 10), sam),
      ]),
    ).toEqual([[6], [5, 4], [3], [2], [1]]);
  });

  it("keeps the desktop app's apart from the same person's elsewhere", () => {
    const onMac = { ...claude, device: "Alex's Mac" };
    const alexOnMac = { userId: "u_alex", name: "Alex Morgan", agent: null, device: "Alex's Mac" };
    const alex = { userId: "u_alex", name: "Alex Morgan", agent: null, device: null };
    expect(
      groups([
        version(5, at(21, 14, 50), onMac),
        version(4, at(21, 14, 45), onMac),
        version(3, at(21, 14, 40), claude),
        version(2, at(21, 14, 30), alexOnMac),
        version(1, at(21, 14, 20), alex),
      ]),
    ).toEqual([[5, 4], [3], [2], [1]]);
  });

  it("starts another after a long pause, but not within one run of an agent", () => {
    const run = (runId: string) => ({ ...claude, runId });
    expect(groups([version(3, at(21, 13, 0), sam), version(2, at(21, 12, 31), sam), version(1, at(21, 12, 0), sam)])).toEqual([[3, 2], [1]]);
    expect(groups([version(4, at(21, 14, 2), run("two")), version(3, at(21, 14, 0), run("one")), version(2, at(21, 12, 0), run("one")), version(1, at(21, 9), sam)])).toEqual([[4], [3, 2], [1]]);
  });

  it("has going back to an older version by itself", () => {
    expect(groups([version(4, at(21, 14, 4), sam), version(3, at(21, 14, 3), sam, 1), version(2, at(21, 14, 2), sam), version(1, at(21, 14, 1), sam)])).toEqual([[4], [3], [2, 1]]);
  });

  it("takes them in any order", () => {
    expect(groups([version(1, at(21, 9), sam), version(3, at(21, 14), claude), version(2, at(21, 9, 5), sam)])).toEqual([[3], [2, 1]]);
    expect(groups([])).toEqual([]);
  });
});

describe("version times", () => {
  it("reads like the board: Now, minutes, hours, weekday, date", () => {
    expect(versionTime(new Date(now.getTime() - 20_000).toISOString(), now)).toBe("Now");
    expect(versionTime(new Date(now.getTime() - 12 * 60_000).toISOString(), now)).toBe("12 min ago");
    expect(versionTime(new Date(now.getTime() - 3 * 3_600_000).toISOString(), now)).toBe("3 h ago");
    expect(versionTime(at(20, 9), now)).toBe("Fri");
    expect(versionTime(at(9, 10), now)).toBe("Nov 9");
    expect(versionTime(new Date(2025, 2, 3).toISOString(), now)).toBe("Mar 3, 2025");
  });
});

describe("delimited text", () => {
  it("reads quotes, delimiters and line breaks inside cells", () => {
    expect(parseDelimited('Account,Note\r\n"Ferro & Sons","said ""hi"", then left"\n"Two\nlines",x\n')).toEqual([
      ["Account", "Note"],
      ["Ferro & Sons", 'said "hi", then left'],
      ["Two\nlines", "x"],
    ]);
  });

  it("keeps empty cells and ignores a byte order mark and the last line break", () => {
    expect(parseDelimited("﻿a,,c\n,,\n")).toEqual([
      ["a", "", "c"],
      ["", "", ""],
    ]);
    expect(parseDelimited("")).toEqual([]);
    expect(parseDelimited("a\tb\n1\t2", "\t")).toEqual([
      ["a", "b"],
      ["1", "2"],
    ]);
  });

  it("writes back what it reads", () => {
    const rows = [
      ["Account", "Note"],
      ["Ferro & Sons", 'said "hi", then left'],
    ];
    expect(parseDelimited(formatDelimited(rows))).toEqual(rows);
  });

  it("names columns like a spreadsheet", () => {
    expect([0, 1, 25, 26, 27, 701, 702].map(columnLetter)).toEqual(["A", "B", "Z", "AA", "AB", "ZZ", "AAA"]);
  });
});

describe("file kinds", () => {
  it("decides how a file shows", () => {
    expect(fileKind("plan.md")).toBe("markdown");
    expect(fileKind("README")).toBe("text");
    expect(fileKind("notes.txt")).toBe("text");
    expect(fileKind("data.json")).toBe("text");
    expect(fileKind("q4.csv")).toBe("csv");
    expect(fileKind("q4.tsv")).toBe("tsv");
    expect(fileKind("tracking.xlsx")).toBe("xlsx");
    expect(fileKind("logo.png")).toBe("image");
    expect(fileKind("deck.pdf")).toBe("pdf");
    expect(fileKind("archive.zip")).toBe("other");
    expect(fileKind("upload", "text/markdown; charset=utf-8")).toBe("markdown");
    expect(isTextKind("csv") && isSheetKind("csv")).toBe(true);
    expect(isTextKind("xlsx")).toBe(false);
  });
});
