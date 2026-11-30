import { describe, expect, it } from "vitest";
import { noticesCoveredBy, parseBudgetNotices, spendInboxItems, type BudgetNotice } from "../inbox-data";
import { parseSpendRequest, type SpendRequest } from "../requests";

const marketing = { id: "b-mkt", scope: "team", name: "Marketing", teamId: "t-1", userId: null } as const;
const sales = { id: "b-sales", scope: "team", name: "Sales", teamId: "t-2", userId: null } as const;

function request(id: string, overrides: Record<string, unknown> = {}): SpendRequest {
  return parseSpendRequest({
    id,
    status: "pending",
    role: "approver",
    budget: { ...marketing, month: "2026-11", limitCents: 100, raisedCents: 0, spentCents: 100, heldCents: 0 },
    month: "2026-11",
    askedBy: { userId: "u-casey", name: "Casey Carter" },
    run: { kind: "task", taskId: "MKT-1", title: "Plan", agent: { id: "otterflo", name: "Otterflo" }, maxCostCents: 500, maxMinutes: 30 },
    allowCents: 500,
    spenders: [],
    createdAt: "2026-11-23T10:00:00.000Z",
    expiresAt: "2026-11-30T10:00:00.000Z",
    ...overrides,
  })!;
}

function notice(id: string, overrides: Partial<BudgetNotice> = {}): BudgetNotice {
  return { id, kind: "budget_spent", budget: { ...marketing }, month: "2026-11", limitCents: 100, spentCents: 100, createdAt: "2026-11-23T09:00:00.000Z", doneAt: null, ...overrides };
}

describe("spendInboxItems", () => {
  it("puts requests to answer and open budget items in Needs you, newest first", () => {
    const { needsYou, handled } = spendInboxItems({
      requests: [request("r-1", { createdAt: "2026-11-23T08:00:00.000Z", budget: { ...sales, month: "2026-11", limitCents: 1, spentCents: 1 } })],
      notices: [notice("n-1")],
    });
    expect(needsYou.map((item) => item.key)).toEqual(["budget_notice:n-1", "spend_request:r-1"]);
    expect(handled).toEqual([]);
  });

  it("leaves out a budget's item while a request about the same budget waits", () => {
    const { needsYou } = spendInboxItems({ requests: [request("r-1")], notices: [notice("n-1"), notice("n-2", { budget: { ...sales } })] });
    expect(needsYou.map((item) => item.key)).toEqual(["spend_request:r-1", "budget_notice:n-2"]);
  });

  it("keeps the asker's outcome until they mark it done, and never their pending request", () => {
    const answered = request("r-2", { role: "asker", status: "allowed", decidedAt: "2026-11-23T11:00:00.000Z" });
    const waiting = request("r-3", { role: "asker" });
    const done = request("r-4", { role: "asker", status: "denied", decidedAt: "2026-11-23T11:00:00.000Z", doneAt: "2026-11-23T12:00:00.000Z" });
    const { needsYou, handled } = spendInboxItems({ requests: [answered, waiting, done], notices: [] });
    expect(needsYou.map((item) => [item.kind, item.key])).toEqual([["spend_outcome", "spend_outcome:r-2"]]);
    expect(handled.map((item) => [item.kind, item.at])).toEqual([["spend_outcome", "2026-11-23T12:00:00.000Z"]]);
  });

  it("lists requests the approver answered, and items marked done, as handled", () => {
    const { needsYou, handled } = spendInboxItems({
      requests: [request("r-5", { status: "raised", decidedAt: "2026-11-23T13:00:00.000Z" })],
      notices: [notice("n-3", { doneAt: "2026-11-23T12:30:00.000Z" })],
    });
    expect(needsYou).toEqual([]);
    expect(handled.map((item) => item.key)).toEqual(["spend_request:r-5", "budget_notice:n-3"]);
  });
});

describe("noticesCoveredBy", () => {
  it("names the same budget's open items for the month the request asked in", () => {
    const notices = [notice("n-1"), notice("n-2", { month: "2026-10" }), notice("n-3", { doneAt: "2026-11-23T10:00:00.000Z" }), notice("n-4", { budget: { ...sales } })];
    expect(noticesCoveredBy(request("r-1"), notices)).toEqual(["n-1"]);
  });
});

describe("parseBudgetNotices", () => {
  it("reads the API's items and skips broken ones", () => {
    const parsed = parseBudgetNotices([
      { id: "n-1", kind: "budget_warning", budget: marketing, month: "2026-11", limitCents: 100, spentCents: 80, createdAt: "2026-11-23T10:00:00.000Z", doneAt: null },
      { id: "n-2", budget: { id: "b", scope: "galaxy" } },
      null,
    ]);
    expect(parsed).toEqual([
      { id: "n-1", kind: "budget_warning", budget: { ...marketing }, month: "2026-11", limitCents: 100, spentCents: 80, createdAt: "2026-11-23T10:00:00.000Z", doneAt: null },
    ]);
  });
});
