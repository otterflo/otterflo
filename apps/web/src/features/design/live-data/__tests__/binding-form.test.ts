import { describe, expect, it } from "vitest";
import {
  bindingFromDraft,
  checkIsCurrent,
  draftFromBinding,
  emptyDraft,
  guessFields,
  hasErrors,
  isQueryable,
  sqlProblem,
  validateDraft,
  type BindingDraft,
  type CheckedQuery,
} from "../binding-form";

const SQL = "select plan, sum(amount) as revenue from invoices where quarter = '2026-Q4' group by plan";
const columns: CheckedQuery["columns"] = [
  { name: "plan", type: "text", masked: false },
  { name: "revenue", type: "numeric", masked: false },
];
const checked: CheckedQuery = { source: "src-1", sql: SQL, columns, rows: 4 };

function draft(overrides: Partial<BindingDraft> = {}): BindingDraft {
  return { ...emptyDraft("src-1"), sql: SQL, shape: "bars", label: "plan", value: "revenue", ...overrides };
}

describe("sqlProblem", () => {
  it("takes one SELECT or WITH", () => {
    expect(sqlProblem(SQL)).toBeNull();
    expect(sqlProblem("with q as (select 1 as v) select v from q")).toBeNull();
    expect(sqlProblem("  SELECT 1 as v;  ")).toBeNull();
  });

  it("refuses an empty query, other statements and more than one", () => {
    expect(sqlProblem("   ")).toBe("Write a query.");
    expect(sqlProblem("delete from invoices")).toMatch(/SELECT or WITH/);
    expect(sqlProblem("select 1; select 2")).toBe("Use one statement.");
  });

  it("allows a semicolon inside a string", () => {
    expect(sqlProblem("select plan from invoices where note = 'a;b'")).toBeNull();
  });

  it("refuses a query over the limit", () => {
    expect(sqlProblem(`select ${"x".repeat(20_001)}`)).toMatch(/20,000/);
  });
});

describe("validateDraft", () => {
  it("accepts a checked draft", () => {
    expect(validateDraft(draft(), checked)).toEqual({});
  });

  it("asks for a source and a query", () => {
    const errors = validateDraft(draft({ source: null, sql: "" }), null);
    expect(errors.source).toBe("Pick a source.");
    expect(errors.sql).toBe("Write a query.");
    expect(errors.check).toBeUndefined();
  });

  it("asks for a check, and again after the query changes", () => {
    expect(validateDraft(draft(), null).check).toBe("Check the query before saving.");
    expect(validateDraft(draft({ sql: `${SQL} order by plan` }), checked).check).toBe("Check the query before saving.");
    expect(validateDraft(draft({ source: "src-2" }), checked).check).toBe("Check the query before saving.");
  });

  it("ignores whitespace around the query when deciding the check is current", () => {
    expect(checkIsCurrent(draft({ sql: `  ${SQL}\n` }), checked)).toBe(true);
  });

  it("needs fields the query has", () => {
    expect(validateDraft(draft({ value: null }), checked).value).toBe("Pick the column with the value.");
    expect(validateDraft(draft({ value: "total" }), checked).value).toBe("The query has no column total.");
    expect(validateDraft(draft({ label: null }), checked).label).toBe("Pick the column with the labels.");
  });

  it("doesn't need labels for a number", () => {
    expect(validateDraft(draft({ shape: "value", label: null }), checked)).toEqual({});
  });

  it("checks the currency code and the title's length", () => {
    expect(validateDraft(draft({ style: "currency", currency: "dollars" }), checked).currency).toMatch(/three-letter/);
    expect(validateDraft(draft({ style: "currency", currency: "eur" }), checked)).toEqual({});
    expect(validateDraft(draft({ title: "x".repeat(81) }), checked).title).toMatch(/80/);
  });

  it("reports whether there are errors", () => {
    expect(hasErrors({})).toBe(false);
    expect(hasErrors({ sql: "Write a query." })).toBe(true);
  });
});

describe("guessFields", () => {
  it("takes the first number as the value and another column as labels", () => {
    expect(guessFields("bars", columns)).toEqual({ label: "plan", value: "revenue" });
  });

  it("leaves labels out of a number", () => {
    expect(guessFields("value", columns)).toEqual({ label: null, value: "revenue" });
  });

  it("falls back to the last column when nothing is numeric", () => {
    expect(guessFields("bars", [{ name: "a", type: "text", masked: false }, { name: "b", type: null, masked: true }])).toEqual({ label: "a", value: "b" });
  });
});

describe("bindingFromDraft", () => {
  it("writes the binding design.json holds", () => {
    expect(bindingFromDraft(draft({ style: "currency", currency: "usd", compact: true, title: " Q4 revenue by plan " }))).toEqual({
      source: "src-1",
      sql: SQL,
      shape: "bars",
      fields: { label: "plan", value: "revenue" },
      format: { style: "currency", currency: "USD", compact: true },
      refresh: "hourly",
      title: "Q4 revenue by plan",
    });
  });

  it("leaves out labels and the title when there are none", () => {
    expect(bindingFromDraft(draft({ shape: "value", label: null }))).toEqual({
      source: "src-1",
      sql: SQL,
      shape: "value",
      fields: { value: "revenue" },
      format: { style: "number" },
      refresh: "hourly",
    });
  });

  it("round-trips through a draft", () => {
    const binding = bindingFromDraft(draft({ style: "percent", refresh: "daily", title: "Share" }));
    expect(bindingFromDraft(draftFromBinding(binding))).toEqual(binding);
  });
});

describe("isQueryable", () => {
  it("allows ready and warning sources only", () => {
    expect(isQueryable({ status: "ready" })).toBe(true);
    expect(isQueryable({ status: "warning" })).toBe(true);
    expect(isQueryable({ status: "untested" })).toBe(false);
    expect(isQueryable({ status: "unreachable" })).toBe(false);
  });
});
