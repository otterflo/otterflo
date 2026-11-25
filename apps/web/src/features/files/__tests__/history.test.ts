import { describe, expect, it } from "vitest";
import type { Version } from "@/lib/storage/types";
import { parseDelimited, formatDelimited, columnLetter } from "../delimited";
import { fileKind, isSheetKind, isTextKind } from "../file-kinds";
import { groupVersions, versionTime } from "../history";

const sam = { userId: "u_sam", name: "Sam Lee", agent: null };
const claude = { userId: "u_priya", name: "Priya Shah", agent: { id: "claude-code", name: "Claude Code" } };

function version(n: number, createdAt: string, createdBy: Version["createdBy"], restoredFrom: number | null = null): Version {
  return { nodeId: "sheet", version: n, size: 1, contentHash: "a".repeat(64), createdAt, createdBy, restoredFrom };
}

// Saturday 21 November 2026, 15:00 local time.
const now = new Date(2026, 10, 21, 15, 0, 0);
const at = (day: number, hour: number, minute = 0) => new Date(2026, 10, day, hour, minute).toISOString();

describe("version history groups", () => {
  it("groups by day, then runs by the same author close in time", () => {
    const sections = groupVersions(
      [
        version(6, at(21, 14, 59), claude),
        version(5, at(21, 14, 40), sam),
        version(4, at(21, 14, 30), sam),
        version(3, at(21, 14, 20), sam),
        version(2, at(20, 9), claude),
        version(1, at(9, 10), sam),
      ],
      now,
    );
    expect(sections.map((section) => section.label)).toEqual(["Today", "This week", "Earlier"]);
    expect(sections[0]!.groups.map((group) => [group.author, group.summary, group.versions.length])).toEqual([
      ["Claude Code for Priya", null, 1],
      ["Sam Lee", "3 edits", 3],
    ]);
    expect(sections[0]!.groups[0]!.agent).toBe(true);
    expect(sections[2]!.groups[0]!.summary).toBe("created the file");
  });

  it("labels the desktop app's versions with the device, one row per device", () => {
    const onMac = { ...claude, device: "Priya's Mac" };
    const priyaOnMac = { userId: "u_priya", name: "Priya Shah", agent: null, device: "Priya's Mac" };
    const priya = { userId: "u_priya", name: "Priya Shah", agent: null, device: null };
    const sections = groupVersions(
      [
        version(5, at(21, 14, 50), onMac),
        version(4, at(21, 14, 45), onMac),
        version(3, at(21, 14, 40), claude),
        version(2, at(21, 14, 30), priyaOnMac),
        version(1, at(21, 14, 20), priya),
      ],
      now,
    );
    expect(sections[0]!.groups.map((group) => [group.author, group.versions.length, group.agent])).toEqual([
      ["Claude Code on Priya's Mac", 2, true],
      ["Claude Code for Priya", 1, true],
      ["Priya Shah on Priya's Mac", 1, false],
      ["Priya Shah", 1, false],
    ]);
  });

  it("starts a new row after a long pause and around a rewind", () => {
    const sections = groupVersions(
      [
        version(4, at(21, 14, 50), sam, 2),
        version(3, at(21, 13, 0), sam),
        version(2, at(21, 11, 0), sam),
      ],
      now,
    );
    expect(sections[0]!.groups.map((group) => [group.version, group.summary])).toEqual([
      [4, "rewound to v2"],
      [3, null],
      [2, null],
    ]);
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
