import { describe, expect, it } from "vitest";
import { relationIconKind } from "../relation-icon-kind";

describe("relation icons", () => {
  it.each([
    ["table", "table"],
    ["view", "view"],
    ["materialized_view", "materialized"],
    ["foreign_table", "foreign"],
    [" VIEW ", "view"],
  ])("maps %s to %s", (kind, expected) => {
    expect(relationIconKind(kind)).toBe(expected);
  });

  it.each([undefined, null, "", "unknown"])("falls back to a table for %s", (kind) => {
    expect(relationIconKind(kind)).toBe("table");
  });
});
