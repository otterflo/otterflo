import { describe, expect, it } from "vitest";
import { newColumnsRows, newColumnsSummary, newColumnsTables, newColumnsTitle, parseNewColumnsNotices } from "../new-columns";

const item = (id: string, overrides: Record<string, unknown> = {}) => ({
  id,
  kind: "new_columns",
  database: { id: "d-larkspur", name: "Larkspur", teamId: "t-data" },
  policy: "recommended",
  counts: { columns: 3, visible: 1, masked: 1, hidden: 1 },
  columns: [
    { schema: "public", table: "contacts", column: "nickname", type: "text", level: "masked", kind: "personal", reason: "Looks like a person’s name", mask: "name" },
    { schema: "public", table: "contacts", column: "signup_source", type: "text", level: "visible", kind: "plain", reason: null, mask: "full" },
    { schema: "billing", table: "cards", column: "cvv", type: "text", level: "hidden", kind: "secret", reason: "Looks like a secret", mask: "full" },
  ],
  truncated: false,
  createdAt: "2026-11-28T09:00:00.000Z",
  doneAt: null,
  ...overrides,
});

describe("new-columns Inbox items", () => {
  it("reads the API's items, and leaves out what it can't read", () => {
    const [notice, ...rest] = parseNewColumnsNotices([item("n-1"), { id: "n-2" }, null, "nope"]);
    expect(rest).toEqual([]);
    expect(notice).toMatchObject({ id: "n-1", database: { id: "d-larkspur", name: "Larkspur" }, policy: "recommended", counts: { columns: 3 } });
    expect(notice!.columns.map((column) => [column.column, column.level, column.kind])).toEqual([
      ["nickname", "masked", "personal"],
      ["signup_source", "visible", "plain"],
      ["cvv", "hidden", "secret"],
    ]);
    expect(parseNewColumnsNotices({})).toEqual([]);
  });

  it("reads a level it doesn't know as hidden, and a policy it doesn't know as hidden until reviewed", () => {
    const [notice] = parseNewColumnsNotices([
      item("n-1", { policy: "later", columns: [{ schema: "public", table: "t", column: "c", type: "text", level: "open", kind: "?", mask: "?" }] }),
    ]);
    expect(notice!.policy).toBe("hidden");
    expect(notice!.columns[0]).toMatchObject({ level: "hidden", kind: "plain", mask: "full", reason: null });
  });

  it("puts open items in Needs you and done ones in handled, at the time they were done", () => {
    const notices = parseNewColumnsNotices([item("n-1"), item("n-2", { doneAt: "2026-11-28T10:30:00.000Z" })]);
    const { needsYou, handled } = newColumnsRows(notices);
    expect(needsYou.map((row) => [row.key, row.at])).toEqual([["new_columns:n-1", "2026-11-28T09:00:00.000Z"]]);
    expect(handled.map((row) => [row.key, row.at])).toEqual([["new_columns:n-2", "2026-11-28T10:30:00.000Z"]]);
  });

  it("says what came and what it got", () => {
    const [notice] = parseNewColumnsNotices([item("n-1")]);
    expect(newColumnsTitle(notice!)).toBe("3 new columns in Larkspur");
    expect(newColumnsTitle({ ...notice!, counts: { ...notice!.counts, columns: 1 } })).toBe("1 new column in Larkspur");
    expect(newColumnsSummary(notice!)).toBe("Recommended rules · 1 visible · 1 masked · 1 hidden");
    expect(newColumnsSummary({ ...notice!, policy: "hidden" })).toBe("Hidden until you review them");
    expect(newColumnsTables(notice!)).toBe("contacts and billing.cards");
    const many = { columns: ["a", "b", "c", "d"].map((table) => ({ ...notice!.columns[0]!, table })) };
    expect(newColumnsTables(many)).toBe("a, b and 2 more");
  });
});
