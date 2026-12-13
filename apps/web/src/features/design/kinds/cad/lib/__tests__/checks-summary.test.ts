import type { Check } from "@otterflo/cad";
import { describe, expect, it } from "vitest";
import { canLocate, checksSummary } from "../checks-summary";

const warning = (id: string, message: string, at?: Check["at"]): Check => ({ id, severity: "warning", message, at });

describe("checksSummary", () => {
  it("says no errors and counts warnings, with the first issue", () => {
    const summary = checksSummary([
      warning("thin-wall:Base:0", 'A wall of "Base" is 0.8 mm thick, under minWall (1.2 mm).', { part: "Base", point: [0, -25, 10] }),
      warning("overlap:Base|Lid", 'Parts "Base" and "Lid" overlap by 12 mm³.', { part: "Lid" }),
    ]);
    expect(summary.text).toBe("0 errors · 2 warnings");
    expect(summary.first?.id).toBe("thin-wall:Base:0");
  });

  it("uses one error and one warning in the singular, and adds notes only when there are some", () => {
    expect(checksSummary([{ id: "empty", severity: "error", message: "The model is empty." }, warning("large", "Big")]).text).toBe("1 error · 1 warning");
    expect(checksSummary([{ id: "tiny:Base:0", severity: "info", message: "A tiny piece" }]).text).toBe("0 errors · 0 warnings · 1 note");
    expect(checksSummary([]).text).toBe("0 errors · 0 warnings");
    expect(checksSummary([]).first).toBeNull();
  });

  it("lists errors first, then warnings, then notes, each in the engine's order", () => {
    const summary = checksSummary([
      { id: "n1", severity: "info", message: "note" },
      warning("w1", "first warning"),
      { id: "e1", severity: "error", message: "error" },
      warning("w2", "second warning"),
    ]);
    expect(summary.sorted.map((check) => check.id)).toEqual(["e1", "w1", "w2", "n1"]);
    expect(summary.first?.id).toBe("e1");
    expect(summary.parts.map((part) => [part.severity, part.count])).toEqual([
      ["error", 1],
      ["warning", 2],
      ["info", 1],
    ]);
  });

  it("offers Locate only for a check that points at a part or a spot", () => {
    expect(canLocate(warning("a", "a", { part: "Lid" }))).toBe(true);
    expect(canLocate(warning("b", "b", { point: [1, 2, 3] }))).toBe(true);
    expect(canLocate(warning("c", "c"))).toBe(false);
  });
});
