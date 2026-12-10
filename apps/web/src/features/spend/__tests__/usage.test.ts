import { describe, expect, it } from "vitest";
import type { Budget, TeamUsage } from "../api";
import {
  budgetLevel,
  compactTokens,
  daysLeft,
  dictationDetail,
  forPerson,
  fraction,
  monthLimit,
  paceFor,
  percentOf,
  shiftMonth,
  teamRows,
  topWithOthers,
  unpricedModels,
  validateUsageSearch,
} from "../usage";

const budget = (overrides: Partial<Budget>): Budget => ({
  id: "b1",
  scope: "team",
  team: { id: "t-mkt", name: "Marketing" },
  person: null,
  name: "Marketing",
  limitCents: 60_000,
  raisedCents: 0,
  month: "2026-11",
  spentCents: 0,
  heldCents: 0,
  percent: 0,
  updatedAt: null,
  updatedBy: null,
  ...overrides,
});

const team = (id: string | null, name: string, costCents: number): TeamUsage => ({
  team: id ? { id, name } : null,
  costCents,
  inputTokens: 0,
  outputTokens: 0,
  runs: 1,
});

describe("budget levels", () => {
  it("counts a budget spent once less than a cent is left after spend and holds, as the API does", () => {
    expect(budgetLevel(60_000, 60_000)).toBe("spent");
    expect(budgetLevel(59_000, 60_000, 999.5)).toBe("spent");
    expect(budgetLevel(59_000, 60_000, 500)).toBe("warning");
  });

  it("tells owners at 80% of the limit, by spend alone", () => {
    expect(budgetLevel(47_999, 60_000)).toBe("ok");
    expect(budgetLevel(48_000, 60_000)).toBe("warning");
    expect(budgetLevel(10, 0)).toBe("ok");
  });

  it("adds this month's raise to the limit", () => {
    expect(monthLimit({ limitCents: 60_000, raisedCents: 10_000 })).toBe(70_000);
    expect(percentOf(91_840, 120_000)).toBe(76);
    expect(percentOf(-5, 100)).toBe(0);
    expect(fraction(150, 100)).toBe(1);
    expect(fraction(1, 0)).toBe(0);
  });
});

describe("pace and the month", () => {
  const now = new Date("2026-11-23T12:00:00Z");

  it("projects the month from spend so far, for the month going now only", () => {
    // 22.5 of 30 days gone: $3,409.40 so far is on pace for $4,545.87.
    expect(Math.round(paceFor(340_940, "2026-11", now)!)).toBe(454_587);
    expect(paceFor(340_940, "2026-10", now)).toBeNull();
  });

  it("says nothing on the month's first day, when a morning would read as the month", () => {
    expect(paceFor(1_000, "2026-11", new Date("2026-11-01T09:00:00Z"))).toBeNull();
    expect(paceFor(1_000, "2026-11", new Date("2026-11-02T00:00:00Z"))).toBe(30_000);
  });

  it("counts the days left until the reset, today included", () => {
    expect(daysLeft("2026-11", now)).toBe(8);
    expect(daysLeft("2026-11", new Date("2026-11-30T23:00:00Z"))).toBe(1);
    expect(daysLeft("2026-10", now)).toBeNull();
  });

  it("steps through months across years", () => {
    expect(shiftMonth("2026-11", -1)).toBe("2026-10");
    expect(shiftMonth("2026-12", 1)).toBe("2027-01");
    expect(shiftMonth("2026-01", -1)).toBe("2025-12");
  });

  it("keeps only a real month from the address", () => {
    expect(validateUsageSearch({ month: "2026-11" })).toEqual({ month: "2026-11" });
    expect(validateUsageSearch({ month: "2026-13" })).toEqual({ month: undefined });
    expect(validateUsageSearch({ month: 202611 })).toEqual({ month: undefined });
  });
});

describe("teams against their budgets", () => {
  it("joins each team's runs with its budget, and adds budgeted teams that ran nothing", () => {
    const rows = teamRows(
      [team("t-sales", "Sales", 91_840), team(null, "", 2_000), team("t-mkt", "Marketing", 55_000)],
      [
        budget({ id: "b-mkt", team: { id: "t-mkt", name: "Marketing" }, limitCents: 60_000, spentCents: 60_000 }),
        budget({ id: "b-eng", team: { id: "t-eng", name: "Engineering" }, name: "Engineering", limitCents: 150_000, spentCents: 0 }),
        budget({ id: "b-ws", scope: "workspace", team: null, name: "Acme", limitCents: 500_000 }),
      ],
    );
    expect(rows.map((row) => [row.team?.name ?? null, row.spentCents, row.limitCents, row.level])).toEqual([
      ["Sales", 91_840, null, "ok"],
      // The bar is the budget's own spend: every run it charged, not just these.
      ["Marketing", 60_000, 60_000, "spent"],
      ["Engineering", 0, 150_000, "ok"],
      // Chat runs charge no team: last, with no budget.
      [null, 2_000, null, "ok"],
    ]);
    expect(rows[1]!.costCents).toBe(55_000);
    expect(rows[1]!.percent).toBe(100);
  });

  it("measures a raised budget against the month's limit", () => {
    const [row] = teamRows([team("t-mkt", "Marketing", 60_000)], [budget({ limitCents: 60_000, raisedCents: 25_000, spentCents: 60_000 })]);
    expect(row).toMatchObject({ limitCents: 85_000, level: "ok", percent: 70 });
  });
});

describe("breakdowns", () => {
  it("shows four rows and folds the rest into one", () => {
    const groups = [5, 4, 3, 2, 1, 1].map((costCents, index) => ({ key: String(index), costCents }));
    expect(topWithOthers(groups)).toEqual({ shown: groups.slice(0, 4), others: { count: 2, costCents: 2 } });
    expect(topWithOthers(groups.slice(0, 3)).others).toBeNull();
  });

  it("writes token counts short", () => {
    expect(compactTokens(18_400_000)).toBe("18.4M");
    expect(compactTokens(2_100_000)).toBe("2.1M");
    expect(compactTokens(940_000)).toBe("940K");
    expect(compactTokens(1_000)).toBe("1K");
    expect(compactTokens(312)).toBe("312");
  });

  it("asks for a price only for the workspace's own models that ran without one", () => {
    const models = [
      { model: { provider: "openai-compatible", id: "qwen3-coder" }, costCents: 0, inputTokens: 2_000_000, outputTokens: 100_000, runs: 3 },
      { model: { provider: "openai-compatible", id: "llama-4-maverick" }, costCents: 40, inputTokens: 10, outputTokens: 10, runs: 1 },
      { model: { provider: "anthropic", id: "claude-opus-5-5" }, costCents: 190_460, inputTokens: 1, outputTokens: 1, runs: 9 },
    ];
    expect(unpricedModels(models, [{ provider: "openai-compatible", model: "llama-4-maverick" }]).map((group) => group.model.id)).toEqual(["qwen3-coder"]);
  });

  it("names who a run acted for by first name", () => {
    expect(forPerson("Alex Morgan")).toBe("for Alex");
    expect(forPerson("sam@acme.example")).toBe("for sam@acme.example");
  });
});

describe("dictationDetail", () => {
  it("counts the month's dictations and their audio", () => {
    expect(dictationDetail({ count: 12, seconds: 245 })).toBe("12 dictations · 4 min");
    expect(dictationDetail({ count: 1, seconds: 20 })).toBe("1 dictation · 20 sec");
    expect(dictationDetail({ count: 3, seconds: 59.6 })).toBe("3 dictations · 1 min");
  });
});
