import { describe, expect, it } from "vitest";
import { parseBudget, parseBudgetList, parseModelPrices, parseUsage } from "../api";

describe("budgets from the API", () => {
  it("reads a budget, treating a missing raise as none", () => {
    const budget = parseBudget({
      id: "b1",
      scope: "team",
      team: { id: "t1", name: "Marketing" },
      person: null,
      name: "Marketing",
      limitCents: 60_000,
      month: "2026-11",
      spentCents: 48_123.5,
      heldCents: 200,
      percent: 80,
      updatedAt: "2026-11-23T10:42:00.000Z",
      updatedBy: { userId: "u1", name: "Dana Brooks" },
    });
    expect(budget).toMatchObject({ raisedCents: 0, spentCents: 48_123.5, percent: 80, team: { id: "t1", name: "Marketing" }, updatedBy: { name: "Dana Brooks" } });
  });

  it("works out percent over the month's limit when the API leaves it out", () => {
    expect(parseBudget({ id: "b1", scope: "workspace", limitCents: 1_000, raisedCents: 1_000, spentCents: 1_500 })?.percent).toBe(75);
  });

  it("drops entries it can't read", () => {
    expect(parseBudgetList({ month: "2026-11", budgets: [{ id: "b1", scope: "galaxy" }, null, { scope: "person" }] })).toEqual({ month: "2026-11", budgets: [] });
    expect(parseBudgetList(undefined)).toEqual({ month: "", budgets: [] });
  });
});

describe("usage from the API", () => {
  it("reads the totals, the groups and the top runs, keeping who can't see a chat", () => {
    const usage = parseUsage({
      month: "2026-11",
      scope: "workspace",
      totals: { costCents: 500, heldCents: 0, inputTokens: 10, outputTokens: 2, runs: 3, unpricedRuns: 1 },
      byTeam: [{ team: null, costCents: 400, inputTokens: 1, outputTokens: 1, runs: 1 }],
      byPerson: [{ person: { userId: "u1", name: "Casey Carter" }, costCents: 400, inputTokens: 1, outputTokens: 1, runs: 1 }, { costCents: 1 }],
      byAgent: [{ agent: { id: "otterflo", name: "Otterflo" }, costCents: 500, inputTokens: 1, outputTokens: 1, runs: 3 }],
      byModel: [{ model: { provider: "anthropic", id: "claude-opus-5-5" }, costCents: 500, inputTokens: 1, outputTokens: 1, runs: 3 }],
      topRuns: [
        {
          runId: "r1",
          kind: "chat",
          chatId: null,
          taskId: null,
          agent: { id: "otterflo", name: "Otterflo" },
          model: { provider: "anthropic", id: "claude-opus-5-5" },
          person: { userId: "u1", name: "Casey Carter" },
          team: null,
          status: "stopped",
          costCents: 400,
          inputTokens: 1,
          outputTokens: 1,
          createdAt: "2026-11-20T10:00:00.000Z",
          contentHidden: true,
        },
      ],
    });
    expect(usage.totals).toEqual({ costCents: 500, heldCents: 0, inputTokens: 10, outputTokens: 2, runs: 3, unpricedRuns: 1 });
    expect(usage.byTeam[0]!.team).toBeNull();
    expect(usage.byPerson).toHaveLength(1);
    expect(usage.topRuns[0]).toMatchObject({ kind: "chat", chatId: null, contentHidden: true, status: "stopped" });
  });

  it("keeps the included allowance only while the deployment includes models", () => {
    expect(parseUsage({ included: { allowanceCents: 500, spentCents: 120, heldCents: 30 } }).included).toEqual({ allowanceCents: 500, spentCents: 120, heldCents: 30 });
    expect(parseUsage({}).included).toBeNull();
  });

  it("reads search answers' month, none from an API from before them", () => {
    expect(parseUsage({ answers: { count: 3, costCents: 1.5, heldCents: 0.2, inputTokens: 900, outputTokens: 60 } }).answers).toEqual({
      count: 3,
      costCents: 1.5,
      heldCents: 0.2,
      inputTokens: 900,
      outputTokens: 60,
    });
    expect(parseUsage({}).answers).toEqual({ count: 0, costCents: 0, heldCents: 0, inputTokens: 0, outputTokens: 0 });
  });

  it("reads images' and dictation's month, and leaves them out for an API from before them", () => {
    const usage = parseUsage({
      images: { count: 2, costCents: 104, heldCents: 0, inputTokens: 40, outputTokens: 2240 },
      dictation: { count: 12, costCents: 1.8, heldCents: 0.4, seconds: 245 },
    });
    expect(usage.images).toEqual({ count: 2, costCents: 104, heldCents: 0, inputTokens: 40, outputTokens: 2240 });
    expect(usage.dictation).toEqual({ count: 12, costCents: 1.8, heldCents: 0.4, seconds: 245 });
    expect(parseUsage({}).dictation).toBeUndefined();
    expect(parseUsage({}).images).toBeUndefined();
  });

  it("reads a member's own usage, and nothing as nothing", () => {
    expect(parseUsage({ scope: "own" }).scope).toBe("own");
    expect(parseUsage(null)).toMatchObject({ scope: "workspace", topRuns: [], totals: { runs: 0, costCents: 0 } });
  });
});

describe("model prices from the API", () => {
  it("keeps a cached price only when there is one", () => {
    expect(
      parseModelPrices([
        { id: "m1", provider: "openai-compatible", model: "llama3.3:70b", inputUsdPerMTok: 0.6, outputUsdPerMTok: 2.4, cachedInputUsdPerMTok: null },
        { id: "m2", model: "qwen3-coder", inputUsdPerMTok: 0.2, outputUsdPerMTok: 0.6, cachedInputUsdPerMTok: 0.05 },
        { model: "no-id" },
      ]),
    ).toMatchObject([
      { id: "m1", cachedInputUsdPerMTok: null },
      { id: "m2", provider: "openai-compatible", cachedInputUsdPerMTok: 0.05 },
    ]);
  });
});
