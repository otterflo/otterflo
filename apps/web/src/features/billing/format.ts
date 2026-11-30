/*
 * What Settings › Billing says and offers (contracts/plans-and-billing.md), as plain functions:
 * money, hours and storage, the plan's lines, who may do what, what a plan change does and when,
 * credit and its ledger, invoices, the card, the API's refusals and the return from Stripe.
 */
import { isApiError } from "@/lib/http/errors";
import { plural } from "@/features/chats/format";
import { bytesLabel } from "@/features/cloud/format";
import { formatCents } from "@/features/spend/money";
import type {
  Billing,
  BuyablePlanId,
  CreditEntry,
  CreditLedgerPage,
  CreditReason,
  CreditView,
  Feature,
  Interval,
  Invoice,
  PlanId,
  PlanOffer,
  Plans,
  WorkspaceBilling,
} from "./types";

// Numbers -----------------------------------------------------------------------------------------

/** Micro-dollars as dollars: "$1.20", "-$4.20". `whole` drops ".00" from round amounts ("$3"). */
export function formatMicros(micros: number, options: { whole?: boolean } = {}): string {
  return formatCents((Number.isFinite(micros) ? micros : 0) / 10_000, options);
}

/** A price in cents: "$14", "$140", "$12.50". */
export function formatPrice(cents: number): string {
  return formatCents(cents, { whole: true });
}

/** Sandbox seconds: "0 hours", "42 min", "1 hour", "2.5 hours", "15 hours". */
export function hoursLabel(seconds: number): string {
  const value = Math.max(0, Number.isFinite(seconds) ? seconds : 0);
  if (value === 0) return "0 hours";
  if (value < 3_600) return `${Math.max(1, Math.round(value / 60))} min`;
  const hours = value / 3_600;
  const shown = hours >= 10 ? Math.round(hours) : Math.round(hours * 10) / 10;
  return shown === 1 ? "1 hour" : `${shown} hours`;
}

/** Stored bytes, decimal as the cloud meters them: "640 MB", "2 GB", "1 TB". */
export function storageLabel(bytes: number): string {
  return bytesLabel(bytes);
}

// Dates -----------------------------------------------------------------------------------------

/** "Dec 30", or "Dec 30, 2027" outside this year (UTC, as the periods are). */
export function shortDate(iso: string | null | undefined, now: Date = new Date()): string {
  if (!iso) return "";
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return "";
  const sameYear = date.getUTCFullYear() === now.getUTCFullYear();
  return date.toLocaleDateString("en-US", { month: "short", day: "numeric", ...(sameYear ? {} : { year: "numeric" }), timeZone: "UTC" });
}

/** "Nov 30 – Dec 30". */
export function periodLabel(start: string, end: string, now: Date = new Date()): string {
  return `${shortDate(start, now)} – ${shortDate(end, now)}`;
}

// Plans -----------------------------------------------------------------------------------------

/** The plans a workspace can pick, in order. */
export const BUYABLE_PLANS: readonly BuyablePlanId[] = ["free", "pro", "team", "business"];

const PLAN_NAMES: Record<PlanId, string> = { free: "Free", pro: "Pro", team: "Team", business: "Business", enterprise: "Enterprise" };
const RANK: Record<PlanId, number> = { free: 0, pro: 1, team: 2, business: 3, enterprise: 4 };

/** A plan's name from the plans when they're loaded, else its own. */
export function planName(id: PlanId, plans?: Pick<Plans, "plans"> | null): string {
  return plans?.plans.find((offer) => offer.id === id)?.name ?? PLAN_NAMES[id];
}

export function offerFor(plans: Pick<Plans, "plans"> | null | undefined, id: PlanId): PlanOffer | null {
  return plans?.plans.find((offer) => offer.id === id) ?? null;
}

/** The plans in the picker: Free, Pro, Team and Business, as the cloud sends them. */
export function buyableOffers(plans: Pick<Plans, "plans"> | null | undefined): PlanOffer[] {
  return BUYABLE_PLANS.flatMap((id) => offerFor(plans, id) ?? []);
}

export function isBuyable(id: Billing["plan"]["id"]): id is BuyablePlanId {
  return (BUYABLE_PLANS as readonly string[]).includes(id);
}

/** "Monthly", "Yearly". */
export const INTERVAL_WORDS: Record<Interval, string> = { month: "Monthly", year: "Yearly" };

/** "$14 per editor a month", "$140 per editor a year", "Free". */
export function priceLine(offer: Pick<PlanOffer, "id" | "prices">, interval: Interval): string {
  if (!offer.prices) return "Custom pricing";
  const cents = offer.prices[interval];
  if (cents === 0) return "Free";
  return `${formatPrice(cents)} per editor a ${interval}`;
}

/** What a plan includes: "$3 of AI · 15 cloud hours · 1 TB, per editor" (Free: "per person"). */
export function allowancesLine(offer: Pick<PlanOffer, "id" | "allowances">): string {
  if (!offer.allowances) return "Set by contract";
  const { modelsMicros, sandboxSeconds, storageBytes } = offer.allowances;
  const hours = hoursLabel(sandboxSeconds).replace(/hours?$/, (word) => `cloud ${word}`);
  return `${formatMicros(modelsMicros, { whole: true })} of AI · ${hours} · ${storageLabel(storageBytes)}, per ${offer.id === "free" ? "person" : "editor"}`;
}

export const FEATURE_LABELS: Record<Feature, string> = {
  agent_edit_approvals: "Agent-edit approvals and undo",
  saml_sso: "SAML SSO",
  audit_log: "Audit log",
  priority_support: "Priority support",
};

/** "Team · Yearly", "Free", "Alpha". */
export function planHeadline(plan: Pick<Billing["plan"], "name" | "interval">): string {
  return plan.interval ? `${plan.name} · ${INTERVAL_WORDS[plan.interval]}` : plan.name;
}

export type Tone = "success" | "warning" | "destructive" | "muted";

/** The plan's status word. */
export function statusWord(billing: Pick<Billing, "mode" | "plan">): { text: string; tone: Tone } {
  if (billing.mode !== "billing") return { text: billing.mode === "alpha" ? "Alpha" : "Development", tone: "muted" };
  switch (billing.plan.status) {
    case "active":
      return { text: "Active", tone: "success" };
    case "past_due":
      return { text: "Payment failed", tone: "destructive" };
    case "manual":
      return { text: "By contract", tone: "muted" };
    case "free":
      return { text: "Free", tone: "muted" };
  }
}

/** While past due: when the card failed and what happens next. */
export function pastDueLine(billing: Pick<Billing, "plan">, canManage: boolean, now: Date = new Date()): string | null {
  if (billing.plan.status !== "past_due") return null;
  const when = billing.plan.paymentFailedAt ? ` on ${shortDate(billing.plan.paymentFailedAt, now)}` : "";
  const next = "Stripe tries it again for about two weeks. If it keeps failing, the workspace moves to Free, and nothing is deleted.";
  const who = canManage ? `Update the card to keep ${billing.plan.name}.` : "An owner can update the card.";
  return `The card failed${when}. ${next} ${who}`;
}

/** "4 seats billed (3 committed) · 2 active editors this period". */
export function seatsLine(plan: Pick<Billing["plan"], "id" | "seats" | "committedSeats" | "activeEditors">): string {
  const editors = `${plural(plan.activeEditors, "active editor", "active editors")} this period`;
  if (plan.id === "free" || plan.id === "alpha" || plan.id === "development") return editors;
  const committed = plan.committedSeats ? ` (${plan.committedSeats} committed)` : "";
  return `${plural(plan.seats, "seat", "seats")} billed${committed} · ${editors}`;
}

/** What is scheduled for the period's end, in a sentence, or null. */
export function scheduledLine(billing: Pick<Billing, "plan">, plans?: Pick<Plans, "plans"> | null, now: Date = new Date()): string | null {
  const change = billing.plan.scheduledChange;
  if (!change) return null;
  const at = shortDate(change.at, now);
  if (change.plan === "free") return `The subscription ends ${at}. Then the workspace moves to Free.`;
  if (change.plan === billing.plan.id && change.interval === "month") return `Monthly billing starts ${at}, when the year ends.`;
  const interval = change.interval ? ` (${INTERVAL_WORDS[change.interval].toLowerCase()})` : "";
  return `Moves to ${planName(change.plan, plans)}${interval} on ${at}.`;
}

// Allowances ------------------------------------------------------------------------------------

export type MeterKey = "models" | "sandboxes" | "storage";

export interface AllowanceMeter {
  key: MeterKey;
  label: string;
  used: string;
  /** Null: no limit. */
  limit: string | null;
  /** 0 to 100, or null without a limit. */
  percent: number | null;
  tone: "normal" | "warning" | "full";
}

function meterPercent(used: number, limit: number | null): number | null {
  if (limit === null) return null;
  if (limit <= 0) return used > 0 ? 100 : 0;
  return Math.max(0, Math.min(100, Math.round((used / limit) * 100)));
}

function meter(key: MeterKey, label: string, used: number, limit: number | null, show: (value: number) => string): AllowanceMeter {
  const percent = meterPercent(used, limit);
  return {
    key,
    label,
    used: show(used),
    limit: limit === null ? null : show(limit),
    percent,
    tone: percent === null ? "normal" : percent >= 100 ? "full" : percent >= 80 ? "warning" : "normal",
  };
}

/** AI in dollars, Otterflo cloud time in hours, storage in bytes, each against its limit. */
export function allowanceMeters(allowances: Billing["allowances"]): AllowanceMeter[] {
  return [
    meter("models", "AI", allowances.models.usedMicros, allowances.models.limitMicros, (micros) => formatMicros(micros, { whole: true })),
    meter("sandboxes", "Otterflo cloud time", allowances.sandboxes.usedSeconds, allowances.sandboxes.limitSeconds, hoursLabel),
    meter("storage", "Storage", allowances.storage.usedBytes, allowances.storage.limitBytes, storageLabel),
  ];
}

/** "$1.20 of $3", "42 min of 15 hours", "$1.20 · no limit". */
export function meterFigure(entry: Pick<AllowanceMeter, "used" | "limit">): string {
  return entry.limit === null ? `${entry.used} · no limit` : `${entry.used} of ${entry.limit}`;
}

/** The line under the allowances: when they reset, and on Free whose they are. */
export function allowancesNote(billing: Pick<Billing, "plan" | "payer">, now: Date = new Date()): string {
  const resets = `AI and cloud time reset ${shortDate(billing.plan.periodEnd, now)}. Storage is what is stored now.`;
  if (billing.plan.id !== "free") return resets;
  return `On Free, AI and cloud time are your own, shared across your Free workspaces. Storage counts against the owner’s Free storage. ${resets}`;
}

// Who may do what -----------------------------------------------------------------------------

export interface BillingActions {
  /** Pick another plan (Checkout from Free, else a change). */
  changePlan: boolean;
  /** Free: the way on is Pro. */
  upgradeToPro: boolean;
  /** Buy credit, on the saved card or on Stripe's page. */
  buyCredit: boolean;
  /** Turn auto top-up on or off (needs a card to turn on). */
  autoTopUp: boolean;
  /** Stripe's Customer Portal: the card, billing details and invoices. */
  portal: boolean;
  /** Credit, invoices and the card are worth a section (anything but alpha and development). */
  showsMoney: boolean;
  /** Why this person can't buy, when they can't: null for an owner who can. */
  note: string | null;
}

export const OWNERS_ONLY = "Only the workspace’s owners can change its plan or buy credit.";

/** What the page offers this person, from the billing alone. */
export function billingActions(billing: WorkspaceBilling): BillingActions {
  const selling = billing.mode === "billing";
  const enterprise = billing.plan.id === "enterprise";
  const owner = billing.canManage;
  const free = billing.plan.id === "free";
  const note = !selling
    ? "Plans and credit open at launch. Until then, the alpha’s limits apply and nothing is billed."
    : enterprise
      ? "This workspace’s Enterprise plan is set by contract. Contact Otterflo to change it."
      : !owner
        ? OWNERS_ONLY
        : null;
  return {
    changePlan: selling && owner && !enterprise,
    upgradeToPro: selling && owner && free,
    buyCredit: selling && owner && billing.credit.canBuy,
    autoTopUp: selling && owner && billing.credit.canBuy,
    portal: selling && owner && (billing.card !== null || billing.billingEmail !== null || !free),
    showsMoney: selling,
    note,
  };
}

// Plan changes ----------------------------------------------------------------------------------

export interface PlanChoice {
  plan: BuyablePlanId;
  /** Ignored for Free. */
  interval: Interval;
}

export type PlanChange =
  /** Nothing to do: the current plan, or the change already scheduled. */
  | { kind: "none" }
  /** The current plan again: clears the scheduled change. */
  | { kind: "keep"; scheduledAt: string }
  /** From Free: Stripe's Checkout. */
  | { kind: "checkout" }
  /** An upgrade, or monthly to yearly: now, prorated. */
  | { kind: "now" }
  /** A downgrade, Free (a cancel) or yearly to monthly: at the period's end. */
  | { kind: "at_period_end"; at: string };

/** What picking a plan does (contracts/plans-and-billing.md, "Plans, upgrades, downgrades, proration"). */
export function planChange(plan: Billing["plan"], choice: PlanChoice): PlanChange {
  if (!isBuyable(plan.id)) return { kind: "none" };
  const current = plan.id;
  const interval = choice.plan === "free" ? null : choice.interval;
  const scheduled = plan.scheduledChange;
  if (scheduled && scheduled.plan === choice.plan && (choice.plan === "free" || scheduled.interval === interval)) return { kind: "none" };
  if (current === "free") return choice.plan === "free" ? { kind: "none" } : { kind: "checkout" };
  if (choice.plan === current && interval === plan.interval) return scheduled ? { kind: "keep", scheduledAt: scheduled.at } : { kind: "none" };
  const end: PlanChange = { kind: "at_period_end", at: plan.periodEnd };
  if (choice.plan === "free") return end;
  // Yearly to monthly always waits for the year's end, whatever the plan.
  if (plan.interval === "year" && interval === "month") return end;
  const up = RANK[choice.plan] - RANK[current];
  if (up > 0) return { kind: "now" };
  if (up < 0) return end;
  return plan.interval === "month" && interval === "year" ? { kind: "now" } : end;
}

/** The features a move to `target` turns off at the period's end, by name. */
export function featuresLost(current: readonly Feature[], target: PlanOffer | null): string[] {
  const keeps = new Set(target?.features ?? []);
  return current.filter((feature) => !keeps.has(feature)).map((feature) => FEATURE_LABELS[feature]);
}

export interface PlanChangeWords {
  title: string;
  lines: string[];
  /** The Business features it turns off at the period's end, by name. */
  turnsOff: string[];
  /** A line for people who sign in with SAML SSO, when it turns off. */
  samlLine: string | null;
  confirm: string;
}

/** What the plan dialog says about a choice: what happens now, what at the period's end. */
export function planChangeWords(billing: Pick<Billing, "plan" | "features">, plans: Pick<Plans, "plans"> | null, choice: PlanChoice, now: Date = new Date()): PlanChangeWords {
  const change = planChange(billing.plan, choice);
  const target = offerFor(plans, choice.plan);
  const name = planName(choice.plan, plans);
  const current = billing.plan.name;
  const samePlan = choice.plan === billing.plan.id;
  const yearly = choice.plan !== "free" && choice.interval === "year";
  const price = target && choice.plan !== "free" ? priceLine(target, choice.interval) : null;
  const words = (title: string, lines: string[], confirm: string, turnsOff: string[] = []): PlanChangeWords => ({
    title,
    lines,
    turnsOff,
    samlLine: billing.features.includes("saml_sso") && turnsOff.includes(FEATURE_LABELS.saml_sso) ? "People who sign in with SAML SSO use their passwords or email codes again." : null,
    confirm,
  });

  switch (change.kind) {
    case "none":
      if (samePlan && (choice.plan === "free" || choice.interval === billing.plan.interval)) {
        return words(`${name} is this workspace’s plan`, ["Pick another plan to change it."], "Close");
      }
      return words(`${name} is already scheduled`, [scheduledLine(billing, plans, now) ?? "It starts when this period ends."], "Close");
    case "keep":
      return words(`Keep ${current}`, [`This cancels the change scheduled for ${shortDate(change.scheduledAt, now)}. ${current} carries on as it is.`], `Keep ${current}`);
    case "checkout":
      return words(
        `Subscribe to ${name}`,
        [
          ...(price ? [`${price}, for each active editor.`] : []),
          ...(yearly ? ["Paid upfront for the seats you commit to: 10 months’ price for 12. Editors past them are added as they come, on the next invoice."] : []),
          "You pay on Stripe’s page, then come back here. The plan starts once the payment goes through.",
        ],
        "Continue to checkout",
      );
    case "now": {
      const toYearly = billing.plan.interval === "month" && yearly;
      return words(
        samePlan && toYearly ? "Switch to yearly billing" : `Switch to ${name} now`,
        [
          samePlan ? "Yearly billing starts now: 10 months’ price for 12." : `${name} starts now. Its allowances and features apply at once.`,
          ...(price ? [`${price}, for each active editor.`] : []),
          "Stripe prorates the rest of this period on the next invoice.",
        ],
        samePlan && toYearly ? "Switch to yearly" : `Switch to ${name}`,
      );
    }
    case "at_period_end": {
      const at = shortDate(change.at, now);
      const turnsOff = featuresLost(billing.features, choice.plan === "free" ? offerFor(plans, "free") : target);
      if (choice.plan === "free") {
        return words(
          "Move to Free",
          [
            `The subscription ends ${at}, when this period ends. Until then, the workspace keeps ${current}.`,
            "On Free, AI and cloud time come from each person’s own Free allowance, and storage from the owner’s.",
            "Nothing is deleted. Over Free’s storage, new files can’t be saved until there’s room. Nothing is refunded for the rest of this period.",
          ],
          `Move to Free on ${at}`,
          turnsOff,
        );
      }
      if (samePlan) {
        return words("Switch to monthly billing", [`Monthly billing starts ${at}, when the year ends. Until then, nothing changes.`], `Switch on ${at}`, turnsOff);
      }
      return words(
        `Switch to ${name} on ${at}`,
        [
          `${name} starts ${at}, when this period ends. Until then, the workspace keeps ${current}.`,
          ...(price ? [`${price}, for each active editor.`] : []),
          "Nothing is refunded for the rest of this period.",
        ],
        `Switch on ${at}`,
        turnsOff,
      );
    }
  }
}

/** The seats an annual checkout starts from: the editors active so far, at least 1. */
export function defaultCommittedSeats(plan: Pick<Billing["plan"], "activeEditors">): number {
  return Math.max(1, plan.activeEditors);
}

/** Seats typed in a field: a whole number from 1 to 10,000, or null. */
export function parseSeats(text: string): number | null {
  const cleaned = text.trim();
  if (!/^\d+$/.test(cleaned)) return null;
  const seats = Number(cleaned);
  return seats >= 1 && seats <= 10_000 ? seats : null;
}

/** The price of a choice for some seats: "$560 a year for 4 seats". */
export function totalLine(offer: Pick<PlanOffer, "prices"> | null, interval: Interval, seats: number): string | null {
  if (!offer?.prices) return null;
  return `${formatPrice(offer.prices[interval] * seats)} a ${interval} for ${plural(seats, "seat", "seats")}`;
}

// Credit ----------------------------------------------------------------------------------------

/** Blocks kept between 1 and the most a top-up takes. */
export function clampBlocks(blocks: number, maxBlocks: number): number {
  if (!Number.isFinite(blocks)) return 1;
  return Math.max(1, Math.min(Math.max(1, maxBlocks), Math.round(blocks)));
}

/** "$75 (3 blocks of $25)". */
export function blocksLine(blocks: number, blockCents: number): string {
  return `${formatPrice(blocks * blockCents)} (${plural(blocks, "block", "blocks")} of ${formatPrice(blockCents)})`;
}

/** Under the balance: why it may be negative, or what it pays for. */
export function balanceNote(billing: Pick<Billing, "plan" | "credit">): string {
  if (billing.credit.balanceMicros < 0) return "Negative after a chargeback. Paid use past the allowances stops until it’s settled.";
  if (billing.plan.id === "free") return "Free stops at its allowances. Upgrade to Pro for more.";
  return "Pays for AI, cloud time and storage past the allowances, at list price. Bought credit never expires.";
}

/** What auto top-up does: "When credit drops under $5, it buys one $25 block on the saved card, at most 4 times a day." */
export function autoTopUpLine(plans: Pick<Plans, "credit"> | null | undefined): string {
  if (!plans) return "Buys a block of credit on the saved card when the balance runs low.";
  const { blockCents, autoTopUp } = plans.credit;
  return `When credit drops under ${formatPrice(autoTopUp.belowCents)}, it buys one ${formatPrice(blockCents)} block on the saved card, at most ${plural(autoTopUp.maxPerDay, "time", "times")} a day.`;
}

/** Why auto top-up is off, when the cloud turned it off. */
export function autoTopUpOffLine(credit: Pick<CreditView, "autoTopUp">, plans?: Pick<Plans, "credit"> | null): string | null {
  switch (credit.autoTopUp.offReason) {
    case "declined":
      return "Turned off: the card was declined. Update the card, then turn it on again.";
    case "daily_limit": {
      const times = plans ? plural(plans.credit.autoTopUp.maxPerDay, "time", "times") : "as many times as it may";
      return `Paused until tomorrow (UTC): it topped up ${times} today.`;
    }
    case null:
      return null;
  }
}

export const LEDGER_REASONS: Record<CreditReason, string> = {
  top_up: "Credit bought",
  auto_top_up: "Auto top-up",
  models: "AI past the allowance",
  sandboxes: "Cloud time past the allowance",
  storage: "Storage past the plan",
  refund: "Refund",
  grant: "Credit from Otterflo",
  chargeback: "Chargeback",
  adjustment: "Adjustment",
};

/** "+$25.00", "-$1.20". */
export function ledgerAmount(entry: Pick<CreditEntry, "amountMicros">): string {
  const amount = formatMicros(Math.abs(entry.amountMicros));
  return entry.amountMicros < 0 ? `-${amount}` : `+${amount}`;
}

/** The next page's `before`, or undefined at the end (TanStack Query's "no more pages"). */
export function nextLedgerCursor(page: Pick<CreditLedgerPage, "next">): string | undefined {
  return page.next ?? undefined;
}

/** The pages as one list, newest first, each entry once. */
export function ledgerEntries(pages: readonly Pick<CreditLedgerPage, "entries">[] | undefined): CreditEntry[] {
  const seen = new Set<string>();
  const entries: CreditEntry[] = [];
  for (const page of pages ?? []) {
    for (const entry of page.entries) {
      if (seen.has(entry.id)) continue;
      seen.add(entry.id);
      entries.push(entry);
    }
  }
  return entries;
}

// Invoices and the card -------------------------------------------------------------------------

export const INVOICE_STATUS: Record<Invoice["status"], { text: string; tone: Tone }> = {
  draft: { text: "Draft", tone: "muted" },
  open: { text: "Due", tone: "warning" },
  paid: { text: "Paid", tone: "success" },
  uncollectible: { text: "Unpaid", tone: "destructive" },
  void: { text: "Void", tone: "muted" },
};

const BRANDS: Record<string, string> = {
  visa: "Visa",
  mastercard: "Mastercard",
  amex: "American Express",
  discover: "Discover",
  diners: "Diners Club",
  jcb: "JCB",
  unionpay: "UnionPay",
};

/** "Visa ending 4242 · expires 08/28". */
export function cardLine(card: Billing["card"]): string | null {
  if (!card) return null;
  const brand = BRANDS[card.brand.toLowerCase()] ?? (card.brand ? card.brand.charAt(0).toUpperCase() + card.brand.slice(1) : "Card");
  return `${brand} ending ${card.last4} · expires ${String(card.expMonth).padStart(2, "0")}/${String(card.expYear % 100).padStart(2, "0")}`;
}

// Refusals --------------------------------------------------------------------------------------

const CONFLICTS: Record<string, string> = {
  billing_off: "Plans and credit open at launch. Nothing was charged.",
  has_subscription: "This workspace already has a plan. Change it here instead.",
  no_subscription: "This workspace has no paid plan yet. Pick one to go to checkout.",
  no_customer: "There’s no card or invoice yet. Buying a plan or credit adds them.",
  no_card: "There’s no saved card. Pay on Stripe’s page once to save one.",
  free_cannot_buy_credit: "Free can’t buy credit. Upgrade to Pro for more.",
  enterprise: "This workspace’s Enterprise plan is set by contract. Contact Otterflo to change it.",
};

/** The `reason` of a refusal, beside its code and message. */
export function refusalReason(error: unknown): string | null {
  if (!isApiError(error) || !error.body || typeof error.body !== "object") return null;
  const reason = (error.body as { error?: { reason?: unknown } }).error?.reason;
  return typeof reason === "string" ? reason : null;
}

/** A billing refusal in plain words (contracts/product-api.md, "Billing (hosted)", Refusals). */
export function billingProblem(error: unknown): string {
  if (!isApiError(error)) return error instanceof Error && error.message ? error.message : "Something went wrong. Try again.";
  if (error.status === 0) return error.message;
  if (error.status === 403) return OWNERS_ONLY;
  if (error.status === 409 || error.code === "conflict") {
    const reason = refusalReason(error);
    return (reason && CONFLICTS[reason]) || error.message || "Billing changed meanwhile. Read the page again and retry.";
  }
  if (error.status === 402 || error.code === "payment_failed") return error.message ? `The card was declined: ${error.message}` : "The card was declined.";
  if (error.status === 400 || error.code === "invalid") return error.message || "That wasn’t accepted. Check it and try again.";
  if (error.status === 503 || error.code === "unavailable") return "Billing can’t be reached right now. Nothing changed. Try again in a minute.";
  if (error.status === 404) return "Billing is only on hosted Otterflo.";
  return error.message || "Something went wrong. Try again.";
}

/** Refusals after which the page should read the billing again: it changed under the person. */
export function refusalChangesView(error: unknown): boolean {
  const reason = refusalReason(error);
  return reason === "has_subscription" || reason === "no_subscription" || reason === "billing_off" || reason === "enterprise" || reason === "no_card";
}

// Coming back from Stripe -------------------------------------------------------------------------

export interface BillingSearch {
  checkout?: "success" | "canceled";
  session?: string;
  portal?: string;
}

/** `?checkout=success|canceled&session=…` from Checkout, `?portal=…` from the Customer Portal. */
export function validateBillingSearch(search: Record<string, unknown>): BillingSearch {
  const text = (value: unknown) => (typeof value === "string" && value ? value : undefined);
  return {
    checkout: search.checkout === "success" || search.checkout === "canceled" ? search.checkout : undefined,
    session: text(search.session),
    portal: text(search.portal) ?? (search.portal === true || search.portal === 1 ? "1" : undefined),
  };
}

/** What to say on the way back, or null when the address says nothing. */
export function returnNotice(search: BillingSearch): { tone: "success" | "message"; text: string; description?: string } | null {
  if (search.checkout === "success") return { tone: "success", text: "Payment received", description: "Billing updates here as soon as Stripe confirms it." };
  if (search.checkout === "canceled") return { tone: "message", text: "Checkout canceled", description: "Nothing was charged." };
  return null;
}

/** Whether the address carries a return from Stripe, to read the billing again and clear it. */
export function isReturn(search: BillingSearch): boolean {
  return !!(search.checkout || search.portal || search.session);
}
