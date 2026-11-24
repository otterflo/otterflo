import { describe, expect, it } from "vitest";
import { ApiError } from "@/lib/http/errors";
import {
  allowNote,
  budgetRefusal,
  daysLeft,
  outcomeTitle,
  parseSpendRequest,
  raiseSteps,
  refusalDetail,
  refusalTitle,
  requestTitle,
  runLabel,
  runLimits,
  stoppedByBudget,
  type SpendRequest,
} from "../requests";

const marketing = { id: "b-1", scope: "team", name: "Marketing", teamId: "t-1", userId: null } as const;

function request(overrides: Record<string, unknown> = {}): SpendRequest {
  const parsed = parseSpendRequest({
    id: "r-1",
    status: "pending",
    role: "approver",
    budget: { ...marketing, month: "2026-11", limitCents: 60_000, raisedCents: 0, spentCents: 60_000, heldCents: 0 },
    month: "2026-11",
    askedBy: { userId: "u-marcus", name: "Marcus Lee" },
    run: {
      kind: "task",
      taskId: "MKT-15",
      chatId: null,
      title: "Finish the pricing FAQ",
      folder: "/Marketing/Spring launch",
      agent: { id: "codex", name: "Codex" },
      model: { provider: "openai", id: "gpt-6.2-sol" },
      maxCostCents: 500,
      maxMinutes: 30,
      stoppedRunId: null,
    },
    allowCents: 500,
    spenders: [{ userId: "u-marcus", name: "Marcus Lee", spentCents: 41_260 }, { userId: "bad" }, "nope"],
    createdAt: "2026-11-23T10:00:00.000Z",
    expiresAt: "2026-11-30T10:00:00.000Z",
    decidedBy: null,
    decidedAt: null,
    raisedCents: null,
    startedRunId: null,
    startError: null,
    doneAt: null,
    ...overrides,
  });
  if (!parsed) throw new Error("fixture did not parse");
  return parsed;
}

describe("parseSpendRequest", () => {
  it("reads a request as the API sends it", () => {
    const parsed = request();
    expect(parsed).toMatchObject({ id: "r-1", status: "pending", role: "approver", budget: { name: "Marketing", limitCents: 60_000 }, allowCents: 500 });
    expect(parsed.spenders).toEqual([
      { userId: "u-marcus", name: "Marcus Lee", spentCents: 41_260 },
      { userId: "bad", name: "Former member", spentCents: 0 },
    ]);
  });

  it("leaves out what it can't read", () => {
    expect(parseSpendRequest({ id: "r-1" })).toBeNull();
    expect(parseSpendRequest(null)).toBeNull();
    expect(request({ status: "unknown" }).status).toBe("pending");
  });
});

describe("budgetRefusal", () => {
  const body = {
    error: {
      code: "budget_spent",
      message: "Marketing's budget for November is spent: $600.00 of $600.00. An owner or admin can raise it.",
      budget: marketing,
      month: "2026-11",
      limitCents: 60_000,
      spentCents: 60_000,
      heldCents: 0,
      requestable: true,
    },
  };

  it("reads a refusal the person can ask to go over", () => {
    const error = new ApiError("api", 403, "budget_spent", body.error.message, body);
    expect(budgetRefusal(error)).toMatchObject({ budget: { id: "b-1", scope: "team" }, month: "2026-11", limitCents: 60_000, spentCents: 60_000 });
  });

  it("is null for other errors, and for a refusal nobody can ask about", () => {
    expect(budgetRefusal(new ApiError("api", 403, "run_budget_over_cap", "Members can start runs of up to $5.00", { error: { code: "run_budget_over_cap" } }))).toBeNull();
    const slice = { error: { ...body.error, requestable: undefined } };
    expect(budgetRefusal(new ApiError("api", 403, "budget_spent", "spent", slice))).toBeNull();
    expect(budgetRefusal(new Error("boom"))).toBeNull();
  });
});

describe("words", () => {
  const refusal = { budget: marketing, month: "2026-11", limitCents: 60_000, spentCents: 60_000 };

  it("names the refusal as the board does", () => {
    expect(refusalTitle(refusal)).toBe("Marketing's November budget is spent");
    expect(refusalDetail(refusal)).toBe("$600.00 of $600. New runs in Marketing can't start until it resets on Dec 1, or an owner or admin lets one through.");
    expect(refusalTitle({ budget: { ...marketing, scope: "workspace", name: "Fernway Software" }, month: "2026-11" })).toBe("The Fernway Software workspace's November budget is spent");
    expect(refusalTitle({ budget: { ...marketing, scope: "person", name: "Dana Reyes" }, month: "2026-12" })).toBe("Your December budget is spent");
    expect(refusalDetail({ ...refusal, budget: { ...marketing, scope: "person", name: "Dana Reyes" } })).toBe("$600.00 of $600. Your new runs can't start until it resets on Dec 1, or an owner or admin lets one through.");
  });

  it("writes the approver's card", () => {
    expect(requestTitle(request())).toBe("Marketing reached its November budget");
    expect(runLimits(request().run)).toBe("Up to $5 · 30 min");
    expect(runLimits({ maxCostCents: 1_250, maxMinutes: 120 })).toBe("Up to $12.50 · 2 h");
    expect(allowNote(request())).toBe("Allow this run lets Marcus's one run go up to $5 over. Everyone else stays refused.");
    const both = request({ budgets: [marketing, { id: "b-ws", scope: "workspace", name: "Fernway Software", teamId: null, userId: null }] });
    expect(both.budgets.map((budget) => budget.id)).toEqual(["b-1", "b-ws"]);
    expect(allowNote(both)).toBe("Allow this run lets Marcus's one run go up to $5 past Marketing's and the workspace's budgets. Everyone else stays refused.");
    expect(runLabel(request().run)).toBe("MKT-15 Finish the pricing FAQ");
    expect(runLabel({ ...request().run, kind: "chat", taskId: null, title: null, chatId: null })).toBe("A chat run");
  });

  it("tells the asker how it went", () => {
    const dana = { userId: "u-dana", name: "Dana Reyes" };
    expect(outcomeTitle(request({ role: "asker", status: "allowed", decidedBy: dana }))).toBe("Dana allowed your run");
    expect(outcomeTitle(request({ role: "asker", status: "raised", decidedBy: dana, raisedCents: 10_000 }))).toBe("Dana raised Marketing's budget by $100");
    expect(outcomeTitle(request({ role: "asker", status: "denied", decidedBy: dana }))).toBe("Dana didn't let your run go over Marketing's budget");
    expect(outcomeTitle(request({ role: "asker", status: "expired" }))).toBe("Your request to go over Marketing's budget expired");
    expect(outcomeTitle(request({ role: "asker", status: "allowed", decidedBy: dana, run: { ...request().run, stoppedRunId: "run-1" } }))).toBe(
      "Dana allowed your run to carry on",
    );
  });

  it("counts the days left in the month, today included", () => {
    expect(daysLeft("2026-11", new Date("2026-11-24T09:00:00Z"))).toBe("7 days left");
    expect(daysLeft("2026-11", new Date("2026-11-30T23:00:00Z"))).toBe("1 day left");
  });

  it("knows a budget's stop from its summary", () => {
    expect(stoppedByBudget("Stopped: Marketing's budget for November is spent.")).toBe(true);
    expect(stoppedByBudget("Stopped by Priya")).toBe(false);
    expect(stoppedByBudget("The run reached its spending limit of $5.00.")).toBe(false);
    expect(stoppedByBudget(null)).toBe(false);
  });
});

describe("raiseSteps", () => {
  it("offers $100, $250 and the limit again for $600, as the board does", () => {
    expect(raiseSteps(60_000)).toEqual([10_000, 25_000, 60_000]);
  });

  it("rounds to plain amounts, in order, without repeats", () => {
    expect(raiseSteps(500_000)).toEqual([50_000, 200_000, 500_000]);
    expect(raiseSteps(100)).toEqual([100]);
    expect(raiseSteps(1_000)).toEqual([100, 500, 1_000]);
  });
});
