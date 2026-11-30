import { describe, expect, it } from "vitest";
import { clockTime, firstName, labelFieldName, lastRunLabel, latestRefresh, liveLayersLabel, needsLabel, refreshLabel } from "../labels";

const at = (hours: number, minutes: number) => new Date(2026, 10, 25, hours, minutes).toISOString();

describe("refresh labels", () => {
  it("names each interval", () => {
    expect(refreshLabel("manual")).toBe("Manual");
    expect(refreshLabel("hourly")).toBe("Every hour");
    expect(refreshLabel("daily")).toBe("Daily");
  });

  it("treats a missing interval as manual", () => {
    expect(refreshLabel(undefined)).toBe("Manual");
    expect(refreshLabel(null)).toBe("Manual");
  });
});

describe("clockTime", () => {
  it("writes the local time without a leading zero on the hour", () => {
    expect(clockTime(at(9, 0))).toBe("9:00");
    expect(clockTime(at(14, 5))).toBe("14:05");
  });

  it("answers null for nothing or a bad date", () => {
    expect(clockTime(null)).toBeNull();
    expect(clockTime("not a date")).toBeNull();
  });
});

describe("lastRunLabel", () => {
  it("writes the time, rows and milliseconds", () => {
    expect(lastRunLabel({ refreshedAt: at(9, 0), rows: [[1], [2], [3], [4]], ms: 41 })).toBe("9:00 · 4 rows · 41 ms");
  });

  it("uses the singular for one row and rounds the time", () => {
    expect(lastRunLabel({ refreshedAt: at(9, 30), rows: [[1]], ms: 1234.6 })).toBe("9:30 · 1 row · 1,235 ms");
  });

  it("leaves out what the result doesn't have", () => {
    expect(lastRunLabel({ refreshedAt: null, rows: [], ms: null })).toBe("0 rows");
    expect(lastRunLabel(null)).toBeNull();
    expect(lastRunLabel({})).toBeNull();
  });
});

describe("the live layers bar", () => {
  it("counts layers", () => {
    expect(liveLayersLabel(1)).toBe("1 live layer");
    expect(liveLayersLabel(2)).toBe("2 live layers");
  });

  it("shows the newest refresh", () => {
    expect(latestRefresh([{ refreshedAt: at(8, 0) }, { refreshedAt: at(9, 0) }, { refreshedAt: null }])).toBe(at(9, 0));
    expect(latestRefresh([{ refreshedAt: null }])).toBeNull();
  });

  it("calls a person by their first name", () => {
    expect(firstName("Sam Taylor")).toBe("Sam");
    expect(firstName("  Robin ")).toBe("Robin");
  });
});

describe("fields by shape", () => {
  it("names the label field the way W108 does", () => {
    expect(labelFieldName("bars")).toBe("Bars");
    expect(labelFieldName("value")).toBeNull();
  });

  it("asks for labels on bars and lines only", () => {
    expect(needsLabel("bars")).toBe(true);
    expect(needsLabel("line")).toBe(true);
    expect(needsLabel("value")).toBe(false);
    expect(needsLabel("table")).toBe(false);
  });
});
