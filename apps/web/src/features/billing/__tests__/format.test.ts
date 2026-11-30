import { describe, expect, it } from "vitest";
import { ApiError } from "@/lib/http/errors";
import {
  allowanceMeters,
  allowancesLine,
  allowancesNote,
  autoTopUpLine,
  autoTopUpOffLine,
  balanceNote,
  billingActions,
  billingProblem,
  blocksLine,
  buyableOffers,
  cardLine,
  clampBlocks,
  defaultCommittedSeats,
  featuresLost,
  formatMicros,
  formatPrice,
  hoursLabel,
  isReturn,
  ledgerAmount,
  ledgerEntries,
  meterFigure,
  nextLedgerCursor,
  offerFor,
  parseSeats,
  pastDueLine,
  periodLabel,
  planChange,
  planChangeWords,
  planHeadline,
  priceLine,
  refusalChangesView,
  returnNotice,
  scheduledLine,
  seatsLine,
  shortDate,
  statusWord,
  storageLabel,
  totalLine,
  validateBillingSearch,
} from "../format";
import { freeBilling, PLANS, teamBilling } from "./fixtures";

const NOW = new Date("2026-11-30T12:00:00.000Z");

const refusal = (status: number, code: string, message: string, extra: Record<string, unknown> = {}) =>
  new ApiError("api", status, code, message, { error: { code, message, ...extra } });

describe("money, hours and storage", () => {
  it("writes micro-dollars and cents as dollars", () => {
    expect(formatMicros(4_200_000)).toBe("$4.20");
    expect(formatMicros(3_000_000, { whole: true })).toBe("$3");
    expect(formatMicros(250_000, { whole: true })).toBe("$0.25");
    expect(formatMicros(-4_200_000)).toBe("-$4.20");
    expect(formatMicros(Number.NaN)).toBe("$0.00");
    expect(formatPrice(1400)).toBe("$14");
    expect(formatPrice(14000)).toBe("$140");
    expect(formatPrice(1250)).toBe("$12.50");
  });

  it("writes sandbox seconds as minutes and hours", () => {
    expect(hoursLabel(0)).toBe("0 hours");
    expect(hoursLabel(20)).toBe("1 min");
    expect(hoursLabel(2_520)).toBe("42 min");
    expect(hoursLabel(3_600)).toBe("1 hour");
    expect(hoursLabel(9_000)).toBe("2.5 hours");
    expect(hoursLabel(54_000)).toBe("15 hours");
    expect(hoursLabel(-5)).toBe("0 hours");
  });

  it("writes storage in decimal units", () => {
    expect(storageLabel(640e6)).toBe("640 MB");
    expect(storageLabel(2e9)).toBe("2 GB");
    expect(storageLabel(1e12)).toBe("1 TB");
  });

  it("writes dates in UTC, with the year only outside this one", () => {
    expect(shortDate("2026-12-30T00:00:00.000Z", NOW)).toBe("Dec 30");
    expect(shortDate("2027-01-30T00:00:00.000Z", NOW)).toBe("Jan 30, 2027");
    expect(shortDate(null, NOW)).toBe("");
    expect(shortDate("not a date", NOW)).toBe("");
    expect(periodLabel("2026-11-30T00:00:00.000Z", "2026-12-30T00:00:00.000Z", NOW)).toBe("Nov 30 – Dec 30");
  });
});

describe("the plans", () => {
  it("lists Free, Pro, Team and Business with their prices and allowances", () => {
    expect(buyableOffers(PLANS).map((offer) => offer.id)).toEqual(["free", "pro", "team", "business"]);
    expect(buyableOffers(null)).toEqual([]);
    const pro = offerFor(PLANS, "pro")!;
    expect(priceLine(pro, "month")).toBe("$14 per editor a month");
    expect(priceLine(pro, "year")).toBe("$140 per editor a year");
    expect(priceLine(offerFor(PLANS, "free")!, "month")).toBe("Free");
    expect(priceLine(offerFor(PLANS, "enterprise")!, "month")).toBe("Custom pricing");
    expect(allowancesLine(pro)).toBe("$3 of AI · 15 cloud hours · 1 TB, per editor");
    expect(allowancesLine(offerFor(PLANS, "free")!)).toBe("$0.25 of AI · 1 cloud hour · 2 GB, per person");
  });

  it("names the plan, its status, seats and what is scheduled", () => {
    const team = teamBilling();
    expect(planHeadline(team.plan)).toBe("Team · Monthly");
    expect(planHeadline(freeBilling().plan)).toBe("Free");
    expect(statusWord(team)).toEqual({ text: "Active", tone: "success" });
    expect(statusWord(teamBilling({}, { status: "past_due" }))).toEqual({ text: "Payment failed", tone: "destructive" });
    expect(statusWord(teamBilling({ mode: "alpha" }, { id: "alpha", name: "Alpha" })).text).toBe("Alpha");
    expect(seatsLine(team.plan)).toBe("4 seats billed · 3 active editors this period");
    expect(seatsLine({ ...team.plan, interval: "year", committedSeats: 5, seats: 5 } as typeof team.plan)).toBe("5 seats billed (5 committed) · 3 active editors this period");
    expect(seatsLine(freeBilling().plan)).toBe("1 active editor this period");
    expect(scheduledLine(team, PLANS, NOW)).toBeNull();
    expect(scheduledLine(teamBilling({}, { scheduledChange: { plan: "free", interval: null, at: "2026-12-30T00:00:00.000Z" } }), PLANS, NOW)).toBe(
      "The subscription ends Dec 30. Then the workspace moves to Free.",
    );
    expect(scheduledLine(teamBilling({}, { scheduledChange: { plan: "pro", interval: "month", at: "2026-12-30T00:00:00.000Z" } }), PLANS, NOW)).toBe(
      "Moves to Pro (monthly) on Dec 30.",
    );
    expect(scheduledLine(teamBilling({}, { interval: "year", scheduledChange: { plan: "team", interval: "month", at: "2027-11-30T00:00:00.000Z" } }), PLANS, NOW)).toBe(
      "Monthly billing starts Nov 30, 2027, when the year ends.",
    );
  });

  it("says the card failed while past due, and who can fix it", () => {
    const pastDue = teamBilling({}, { status: "past_due", paymentFailedAt: "2026-11-28T09:00:00.000Z" });
    expect(pastDueLine(pastDue, true, NOW)).toBe(
      "The card failed on Nov 28. Stripe tries it again for about two weeks. If it keeps failing, the workspace moves to Free, and nothing is deleted. Update the card to keep Team.",
    );
    expect(pastDueLine(pastDue, false, NOW)).toMatch(/An owner can update the card\.$/);
    expect(pastDueLine(teamBilling(), true, NOW)).toBeNull();
  });
});

describe("allowances", () => {
  it("measures AI in dollars, cloud time in hours and storage in bytes", () => {
    const meters = allowanceMeters(teamBilling().allowances);
    expect(meters.map((entry) => [entry.key, meterFigure(entry), entry.percent, entry.tone])).toEqual([
      ["models", "$4.20 of $20", 21, "normal"],
      ["sandboxes", "2.5 hours of 60 hours", 4, "normal"],
      ["storage", "640 MB of 8 TB", 0, "normal"],
    ]);
  });

  it("warns at 80% and is full at 100%; a limit of none has no bar", () => {
    const [models, sandboxes, storage] = allowanceMeters({
      models: { usedMicros: 300_000, limitMicros: 250_000 },
      sandboxes: { usedSeconds: 2_880, limitSeconds: 3_600 },
      storage: { usedBytes: 5e9, limitBytes: null },
    });
    expect([models!.percent, models!.tone]).toEqual([100, "full"]);
    expect([sandboxes!.percent, sandboxes!.tone]).toEqual([80, "warning"]);
    expect([storage!.percent, meterFigure(storage!)]).toEqual([null, "5 GB · no limit"]);
  });

  it("says when they reset, and on Free that they are the person's own", () => {
    expect(allowancesNote(teamBilling(), NOW)).toBe("AI and cloud time reset Dec 30. Storage is what is stored now.");
    expect(allowancesNote(freeBilling(), NOW)).toBe(
      "On Free, AI and cloud time are your own, shared across your Free workspaces. Storage counts against the owner’s Free storage. AI and cloud time reset Dec 1. Storage is what is stored now.",
    );
  });
});

describe("who may do what", () => {
  it("gives an owner on a paid plan every action", () => {
    expect(billingActions(teamBilling())).toEqual({
      changePlan: true,
      upgradeToPro: false,
      buyCredit: true,
      autoTopUp: true,
      portal: true,
      showsMoney: true,
      note: null,
    });
  });

  it("shows admins and members everything but the buttons, and says why", () => {
    const actions = billingActions(teamBilling({ canManage: false }));
    expect(actions).toMatchObject({ changePlan: false, buyCredit: false, autoTopUp: false, portal: false, showsMoney: true });
    expect(actions.note).toBe("Only the workspace’s owners can change its plan or buy credit.");
  });

  it("offers Pro, not credit, on Free", () => {
    expect(billingActions(freeBilling({ canManage: true }))).toMatchObject({ changePlan: true, upgradeToPro: true, buyCredit: false, autoTopUp: false, portal: false });
    expect(billingActions(freeBilling({ canManage: true, card: { brand: "visa", last4: "4242", expMonth: 1, expYear: 2030 } })).portal).toBe(true);
    expect(billingActions(freeBilling({ canManage: false })).upgradeToPro).toBe(false);
  });

  it("hides buying when the mode isn't billing", () => {
    const alpha = billingActions(teamBilling({ mode: "alpha", credit: { balanceMicros: 0, canBuy: false, autoTopUp: { on: false, offReason: null } } }, { id: "alpha", name: "Alpha", interval: null }));
    expect(alpha).toMatchObject({ changePlan: false, upgradeToPro: false, buyCredit: false, autoTopUp: false, portal: false, showsMoney: false });
    expect(alpha.note).toBe("Plans and credit open at launch. Until then, the alpha’s limits apply and nothing is billed.");
  });

  it("leaves Enterprise to its contract", () => {
    const enterprise = billingActions(teamBilling({}, { id: "enterprise", name: "Enterprise", status: "manual", interval: null }));
    expect(enterprise.changePlan).toBe(false);
    expect(enterprise.note).toMatch(/set by contract/);
  });
});

describe("plan changes", () => {
  const team = teamBilling();
  const END = { kind: "at_period_end", at: "2026-12-30T00:00:00.000Z" };

  it("goes to Checkout from Free", () => {
    expect(planChange(freeBilling().plan, { plan: "pro", interval: "year" })).toEqual({ kind: "checkout" });
    expect(planChange(freeBilling().plan, { plan: "free", interval: "month" })).toEqual({ kind: "none" });
  });

  it("upgrades now and downgrades at the period's end", () => {
    expect(planChange(team.plan, { plan: "business", interval: "month" })).toEqual({ kind: "now" });
    expect(planChange(team.plan, { plan: "team", interval: "year" })).toEqual({ kind: "now" });
    expect(planChange(team.plan, { plan: "pro", interval: "month" })).toEqual(END);
    expect(planChange(team.plan, { plan: "free", interval: "month" })).toEqual(END);
    expect(planChange(team.plan, { plan: "team", interval: "month" })).toEqual({ kind: "none" });
  });

  it("waits for the year's end to go monthly, even to a higher plan", () => {
    const yearly = teamBilling({}, { interval: "year", periodEnd: "2027-11-30T00:00:00.000Z" }).plan;
    expect(planChange(yearly, { plan: "team", interval: "month" })).toEqual({ kind: "at_period_end", at: "2027-11-30T00:00:00.000Z" });
    expect(planChange(yearly, { plan: "business", interval: "month" })).toEqual({ kind: "at_period_end", at: "2027-11-30T00:00:00.000Z" });
    expect(planChange(yearly, { plan: "business", interval: "year" })).toEqual({ kind: "now" });
  });

  it("keeps the current plan to clear a scheduled change, and does nothing for the one scheduled", () => {
    const scheduled = teamBilling({}, { scheduledChange: { plan: "pro", interval: "month", at: "2026-12-30T00:00:00.000Z" } }).plan;
    expect(planChange(scheduled, { plan: "team", interval: "month" })).toEqual({ kind: "keep", scheduledAt: "2026-12-30T00:00:00.000Z" });
    expect(planChange(scheduled, { plan: "pro", interval: "month" })).toEqual({ kind: "none" });
    const canceling = teamBilling({}, { scheduledChange: { plan: "free", interval: null, at: "2026-12-30T00:00:00.000Z" } }).plan;
    expect(planChange(canceling, { plan: "free", interval: "year" })).toEqual({ kind: "none" });
  });

  it("changes nothing on Enterprise, alpha or development", () => {
    expect(planChange(teamBilling({}, { id: "enterprise" }).plan, { plan: "pro", interval: "month" })).toEqual({ kind: "none" });
    expect(planChange(teamBilling({}, { id: "alpha" }).plan, { plan: "pro", interval: "month" })).toEqual({ kind: "none" });
  });

  it("says what an upgrade does now", () => {
    const words = planChangeWords(team, PLANS, { plan: "business", interval: "month" }, NOW);
    expect(words.title).toBe("Switch to Business now");
    expect(words.lines).toEqual([
      "Business starts now. Its allowances and features apply at once.",
      "$49 per editor a month, for each active editor.",
      "Stripe prorates the rest of this period on the next invoice.",
    ]);
    expect(words.turnsOff).toEqual([]);
    expect(words.confirm).toBe("Switch to Business");
    expect(planChangeWords(team, PLANS, { plan: "team", interval: "year" }, NOW).title).toBe("Switch to yearly billing");
  });

  it("says a downgrade waits, and which Business features turn off", () => {
    const business = teamBilling({ features: ["agent_edit_approvals", "saml_sso", "audit_log", "priority_support"] }, { id: "business", name: "Business" });
    const words = planChangeWords(business, PLANS, { plan: "team", interval: "month" }, NOW);
    expect(words.title).toBe("Switch to Team on Dec 30");
    expect(words.lines[0]).toBe("Team starts Dec 30, when this period ends. Until then, the workspace keeps Business.");
    expect(words.lines).toContain("Nothing is refunded for the rest of this period.");
    expect(words.turnsOff).toEqual(["Agent-edit approvals and undo", "SAML SSO", "Audit log", "Priority support"]);
    expect(words.samlLine).toBe("People who sign in with SAML SSO use their passwords or email codes again.");
    expect(words.confirm).toBe("Switch on Dec 30");
    expect(featuresLost(["saml_sso"], offerFor(PLANS, "business"))).toEqual([]);
  });

  it("says what moving to Free means", () => {
    const words = planChangeWords(team, PLANS, { plan: "free", interval: "month" }, NOW);
    expect(words.title).toBe("Move to Free");
    expect(words.lines[0]).toBe("The subscription ends Dec 30, when this period ends. Until then, the workspace keeps Team.");
    expect(words.lines.join(" ")).toMatch(/Nothing is deleted/);
    expect(words.confirm).toBe("Move to Free on Dec 30");
  });

  it("says Checkout's terms, yearly seats included", () => {
    const yearly = planChangeWords(freeBilling(), PLANS, { plan: "pro", interval: "year" }, NOW);
    expect(yearly.title).toBe("Subscribe to Pro");
    expect(yearly.lines[0]).toBe("$140 per editor a year, for each active editor.");
    expect(yearly.lines[1]).toMatch(/^Paid upfront for the seats you commit to: 10 months’ price for 12\./);
    expect(yearly.confirm).toBe("Continue to checkout");
    expect(planChangeWords(freeBilling(), PLANS, { plan: "pro", interval: "month" }, NOW).lines).toHaveLength(2);
  });

  it("offers to keep the plan, or says the choice is already in place", () => {
    const scheduled = teamBilling({}, { scheduledChange: { plan: "pro", interval: "month", at: "2026-12-30T00:00:00.000Z" } });
    expect(planChangeWords(scheduled, PLANS, { plan: "team", interval: "month" }, NOW)).toMatchObject({ title: "Keep Team", confirm: "Keep Team" });
    expect(planChangeWords(scheduled, PLANS, { plan: "pro", interval: "month" }, NOW)).toMatchObject({ title: "Pro is already scheduled", lines: ["Moves to Pro (monthly) on Dec 30."] });
    expect(planChangeWords(team, PLANS, { plan: "team", interval: "month" }, NOW).title).toBe("Team is this workspace’s plan");
  });

  it("starts committed seats at the active editors, and reads typed seats", () => {
    expect(defaultCommittedSeats({ activeEditors: 0 })).toBe(1);
    expect(defaultCommittedSeats({ activeEditors: 6 })).toBe(6);
    expect(parseSeats(" 12 ")).toBe(12);
    expect(parseSeats("0")).toBeNull();
    expect(parseSeats("2.5")).toBeNull();
    expect(parseSeats("ten")).toBeNull();
    expect(totalLine(offerFor(PLANS, "team"), "year", 4)).toBe("$1,280 a year for 4 seats");
    expect(totalLine(offerFor(PLANS, "enterprise"), "year", 4)).toBeNull();
  });
});

describe("credit", () => {
  it("keeps blocks between 1 and the most a top-up takes", () => {
    expect(clampBlocks(0, 40)).toBe(1);
    expect(clampBlocks(3, 40)).toBe(3);
    expect(clampBlocks(41, 40)).toBe(40);
    expect(clampBlocks(Number.NaN, 40)).toBe(1);
    expect(blocksLine(3, 2500)).toBe("$75 (3 blocks of $25)");
    expect(blocksLine(1, 2500)).toBe("$25 (1 block of $25)");
  });

  it("explains the balance, a negative one included", () => {
    expect(balanceNote(teamBilling())).toMatch(/^Pays for AI, cloud time and storage past the allowances/);
    expect(balanceNote(teamBilling({ credit: { balanceMicros: -4_000_000, canBuy: true, autoTopUp: { on: false, offReason: null } } }))).toMatch(/^Negative after a chargeback/);
    expect(balanceNote(freeBilling())).toBe("Free stops at its allowances. Upgrade to Pro for more.");
  });

  it("describes auto top-up and why it turned off", () => {
    expect(autoTopUpLine(PLANS)).toBe("When credit drops under $5, it buys one $25 block on the saved card, at most 4 times a day.");
    const credit = (offReason: "declined" | "daily_limit" | null) => ({ autoTopUp: { on: false, offReason } });
    expect(autoTopUpOffLine(credit("declined"))).toBe("Turned off: the card was declined. Update the card, then turn it on again.");
    expect(autoTopUpOffLine(credit("daily_limit"), PLANS)).toBe("Paused until tomorrow (UTC): it topped up 4 times today.");
    expect(autoTopUpOffLine(credit(null))).toBeNull();
  });

  it("pages the ledger with next, each entry once", () => {
    expect(nextLedgerCursor({ next: "entry-50" })).toBe("entry-50");
    expect(nextLedgerCursor({ next: null })).toBeUndefined();
    const entry = (id: string, amountMicros: number) => ({ id, amountMicros, reason: "models" as const, note: null, at: "2026-11-29T00:00:00.000Z" });
    expect(ledgerEntries([{ entries: [entry("c", 1), entry("b", 2)] }, { entries: [entry("b", 2), entry("a", 3)] }]).map((item) => item.id)).toEqual(["c", "b", "a"]);
    expect(ledgerEntries(undefined)).toEqual([]);
    expect(ledgerAmount({ amountMicros: 25_000_000 })).toBe("+$25.00");
    expect(ledgerAmount({ amountMicros: -1_200_000 })).toBe("-$1.20");
  });

  it("writes the card", () => {
    expect(cardLine({ brand: "visa", last4: "4242", expMonth: 8, expYear: 2028 })).toBe("Visa ending 4242 · expires 08/28");
    expect(cardLine({ brand: "link", last4: "0005", expMonth: 12, expYear: 2031 })).toBe("Link ending 0005 · expires 12/31");
    expect(cardLine(null)).toBeNull();
  });
});

describe("refusals", () => {
  it("says each 409 reason in plain words", () => {
    const reasons: Record<string, RegExp> = {
      billing_off: /open at launch/,
      has_subscription: /already has a plan/,
      no_subscription: /no paid plan yet/,
      no_customer: /no card or invoice yet/,
      no_card: /no saved card/,
      free_cannot_buy_credit: /Free can’t buy credit/,
      enterprise: /set by contract/,
    };
    for (const [reason, words] of Object.entries(reasons)) {
      expect(billingProblem(refusal(409, "conflict", "Conflict", { reason }))).toMatch(words);
    }
    expect(billingProblem(refusal(409, "conflict", "Something else", { reason: "new_reason" }))).toBe("Something else");
  });

  it("passes on the decline, the invalid field and the owners-only rule", () => {
    expect(billingProblem(refusal(402, "payment_failed", "Your card has insufficient funds."))).toBe("The card was declined: Your card has insufficient funds.");
    expect(billingProblem(refusal(402, "payment_failed", ""))).toBe("The card was declined.");
    expect(billingProblem(refusal(400, "invalid", "blocks must be at most 40"))).toBe("blocks must be at most 40");
    expect(billingProblem(refusal(403, "forbidden", "Only the workspace's owners can change its plan or buy credit."))).toBe(
      "Only the workspace’s owners can change its plan or buy credit.",
    );
    expect(billingProblem(refusal(503, "unavailable", "Otterflo Cloud is unreachable"))).toMatch(/can’t be reached right now/);
    expect(billingProblem(new ApiError("api", 0, "network_error", "Can't reach Otterflo. Check your connection."))).toBe("Can't reach Otterflo. Check your connection.");
  });

  it("reads the billing again after refusals that mean it changed", () => {
    expect(refusalChangesView(refusal(409, "conflict", "", { reason: "has_subscription" }))).toBe(true);
    expect(refusalChangesView(refusal(402, "payment_failed", "Declined"))).toBe(false);
  });
});

describe("coming back from Stripe", () => {
  it("reads checkout and portal from the address", () => {
    expect(validateBillingSearch({ checkout: "success", session: "cs_1" })).toEqual({ checkout: "success", session: "cs_1", portal: undefined });
    expect(validateBillingSearch({ checkout: "maybe", portal: "fake" })).toEqual({ checkout: undefined, session: undefined, portal: "fake" });
    expect(validateBillingSearch({})).toEqual({ checkout: undefined, session: undefined, portal: undefined });
    expect(isReturn({ portal: "fake" })).toBe(true);
    expect(isReturn({})).toBe(false);
  });

  it("says a payment is on its way, or that nothing was charged", () => {
    expect(returnNotice({ checkout: "success" })).toEqual({ tone: "success", text: "Payment received", description: "Billing updates here as soon as Stripe confirms it." });
    expect(returnNotice({ checkout: "canceled" })).toEqual({ tone: "message", text: "Checkout canceled", description: "Nothing was charged." });
    expect(returnNotice({ portal: "1" })).toBeNull();
  });
});
